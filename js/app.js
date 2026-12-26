/* ==========================================================================
   js/app.js — المنسّق الرئيسي لتطبيق Gemy الشخصي المشفّر
   ========================================================================== */

import {
  createEmptyState,
  normalizeState,
  formatMoney,
  formatNumber,
  makeId,
} from './storage.js';
import {
  hasAccount,
  getAccountMeta,
  createAccount,
  unlockAccount,
  saveEncryptedVault,
  changeAccountPassword,
  downloadEncryptedBackup,
  restoreEncryptedBackup,
  wipeLocalAccount,
} from './auth.js';
import {
  safeEvaluate,
  getCardMetrics,
  formatArabicDate,
  simulatePayoff,
  calculateInstallment,
  calculateUtilizationAdvice,
} from './calculator.js';
import { importMoneyManagerFile, parseMoneyManagerText } from './moneyManager.js';
import { analyzeSpendingAndPriorities } from './advisor.js';
import { exportCardsToCalendar } from './icsExport.js';

let state = createEmptyState();
let sessionKey = null; // مفتاح AES-GCM في الذاكرة فقط أثناء فتح الجلسة
let currentAccount = null;
let currentTab = 'home';
let calcExpr = '0';
let calcJustEvaluated = false;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let toastTimer;
function showToast(message) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

/** حفظ الحالة مشفّرة بالكامل باستخدام AES-256-GCM */
let saveChain = Promise.resolve();
function persistVault() {
  if (!sessionKey) return;
  const snapshot = structuredClone(state);
  saveChain = saveChain
    .then(() => saveEncryptedVault(snapshot, sessionKey))
    .catch((err) => {
      console.error('فشل حفظ الخزنة المشفّرة:', err);
      showToast('تعذر حفظ البيانات المشفّرة');
    });
}

function commit() {
  persistVault();
  renderAll();
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.settings.theme || 'dark');
}

/* ==========================================================================
   شاشة إنشاء الحساب وتسجيل الدخول (Auth Gate)
   ========================================================================== */
function setAuthError(msg) {
  const el = $('#authError');
  if (!el) return;
  if (!msg) {
    el.style.display = 'none';
    el.textContent = '';
  } else {
    el.style.display = 'block';
    el.textContent = msg;
  }
}

function showAuthScreen() {
  $('#appShell').style.display = 'none';
  $('#authScreen').style.display = 'flex';
  setAuthError('');

  const meta = getAccountMeta();
  if (!meta) {
    $('#authTitle').textContent = 'مرحباً بيك في Gemy';
    $('#authSubtitle').textContent = 'أنشئ حسابك الشخصي المشفّر — يبدأ فاضي تماماً وبياناتك على موبايلك وحدك.';
    $('#signupForm').style.display = 'block';
    $('#loginForm').style.display = 'none';
  } else {
    $('#authTitle').textContent = `أهلاً بيك يا ${meta.displayName}`;
    $('#authSubtitle').textContent = 'حسابك محمي ومشفّر بـ AES-256 — افتحه بكلمة المرور أو الـ PIN.';
    $('#loginUserPill').textContent = `@${meta.username}`;
    $('#signupForm').style.display = 'none';
    $('#loginForm').style.display = 'block';
    $('#liPass').value = '';
    setTimeout(() => $('#liPass')?.focus(), 100);
  }
}

function enterApp({ account, cryptoKey, state: loadedState }) {
  currentAccount = account;
  sessionKey = cryptoKey;
  state = normalizeState(loadedState);
  $('#authScreen').style.display = 'none';
  $('#appShell').style.display = 'flex';
  renderAll();
  runInterestComparison();
  runInstallmentCalc();
  runUtilCalc();
}

function lockApp() {
  sessionKey = null;
  state = createEmptyState();
  closeSheet();
  showAuthScreen();
  showToast('تم قفل التطبيق وحماية بياناتك');
}

/* ==========================================================================
   إدارة التبويبات السفلية
   ========================================================================== */
const HEADER_META = {
  home: { title: 'Gemy', sub: 'ملخصك المالي الشخصي' },
  cards: { title: 'كروت الائتمان', sub: 'المواعيد والفوائد والأقساط' },
  calc: { title: 'الحاسبة الذكية', sub: 'احسب الفائدة والتقسيط والـ i-Score' },
  advisor: { title: 'الأولويات', sub: 'تحليل الصرف من Money Manager' },
  settings: { title: 'حسابي', sub: 'الأمان والنسخ المشفّرة والإعدادات' },
};

function switchTab(tab) {
  currentTab = tab;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
  $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const meta = HEADER_META[tab] || HEADER_META.home;
  $('#headerTitle').textContent = meta.title;
  $('#headerSubtitle').textContent =
    tab === 'home' && currentAccount ? `أهلاً، ${currentAccount.displayName}` : meta.sub;
  window.scrollTo({ top: 0, behavior: 'instant' });
  renderAll();
}

/* ==========================================================================
   النوافذ السفلية (Bottom Sheet Modals)
   ========================================================================== */
function openSheet(html) {
  $('#sheetContent').innerHTML = `<div class="sheet-handle"></div>${html}`;
  $('#sheetBackdrop').classList.add('open');
}

function closeSheet() {
  $('#sheetBackdrop').classList.remove('open');
  $('#sheetContent').innerHTML = '';
}

/* ==========================================================================
   مكوّن بطاقة الكريديت المرئية
   ========================================================================== */
function renderCardVisual(card, fullWidth = false) {
  const m = getCardMetrics(card);
  const cur = state.settings.currency;
  const dueText =
    m.nextDue.daysLeft === 0
      ? 'السداد اليوم!'
      : m.nextDue.daysLeft === 1
      ? 'السداد بكرة'
      : `سداد بعد ${m.nextDue.daysLeft} يوم`;
  const pillClass =
    m.statementBalance > 0 && m.nextDue.daysLeft <= 3
      ? 'urgent'
      : m.statementBalance > 0 && m.nextDue.daysLeft <= 7
      ? 'soon'
      : '';

  return `
    <div class="cc-visual cc-theme-${esc(card.theme || 'burgundy')} ${fullWidth ? 'full' : ''}" data-card-id="${esc(card.id)}">
      <div class="cc-top">
        <div>
          <p class="cc-bank">${esc(card.name)}</p>
          <span class="cc-digits">•••• ${esc(card.last4 || '0000')}</span>
        </div>
        <div class="cc-chip"></div>
      </div>
      <div class="cc-mid">
        <div class="cc-bal-label">الرصيد المستخدم</div>
        <div class="cc-bal-val num">${esc(formatMoney(m.balance, cur))}</div>
      </div>
      <div class="cc-bottom">
        <span>الكشف: <strong class="num">${esc(formatMoney(m.statementBalance, cur))}</strong></span>
        <span class="cc-pill ${pillClass}">${dueText}</span>
      </div>
    </div>
  `;
}

/* ==========================================================================
   1. الصفحة الرئيسية
   ========================================================================== */
function renderHome() {
  if (currentTab === 'home' && currentAccount) {
    $('#headerSubtitle').textContent = `أهلاً، ${currentAccount.displayName}`;
  }
  const cur = state.settings.currency;
  const cards = state.cards;
  const totalLimit = cards.reduce((s, c) => s + (Number(c.limit) || 0), 0);
  const totalBalance = cards.reduce((s, c) => s + (Number(c.balance) || 0), 0);
  const totalAvailable = Math.max(0, totalLimit - totalBalance);
  const totalStatement = cards.reduce((s, c) => s + (Number(c.statementBalance) || 0), 0);
  const utilPct = totalLimit > 0 ? Math.min(100, (totalBalance / totalLimit) * 100) : 0;
  const utilClass = utilPct > 60 ? 'danger' : utilPct > 30 ? 'warn' : '';
  const analysis = analyzeSpendingAndPriorities(state);

  $('#homeHero').innerHTML = `
    <div class="hero-summary">
      <div class="hero-label-row">
        <p class="hero-label">إجمالي مديونية الكروت</p>
        <span class="cc-pill">${utilPct.toFixed(0)}% استهلاك</span>
      </div>
      <div class="hero-amount">
        <span class="num">${esc(formatNumber(totalBalance))}</span>
        <span class="hero-currency">${cur === 'EGP' ? 'ج.م' : cur}</span>
      </div>
      <p class="hero-sub">المتاح للإنفاق الآمن بعد الكشف: <strong class="num" style="color:#fff;">${esc(formatMoney(analysis.safeToSpend, cur))}</strong></p>

      <div class="hero-meter" title="خط الـ 30% المثالي للـ i-Score">
        <div class="hero-meter-fill ${utilClass}" style="width:${utilPct.toFixed(1)}%;"></div>
        <div class="hero-meter-mark" style="inset-inline-start:30%;"></div>
      </div>

      <div class="hero-stats">
        <div>
          <span class="hero-stat-label">الكشف المستحق</span>
          <span class="hero-stat-val num">${esc(formatMoney(totalStatement, cur))}</span>
        </div>
        <div>
          <span class="hero-stat-label">الحد المتاح</span>
          <span class="hero-stat-val num">${esc(formatMoney(totalAvailable, cur))}</span>
        </div>
        <div>
          <span class="hero-stat-label">أقساط شهرية</span>
          <span class="hero-stat-val num">${esc(formatMoney(analysis.totalInstallments, cur))}</span>
        </div>
      </div>
    </div>
  `;

  const alerts = [];
  cards.forEach((card) => {
    const m = getCardMetrics(card);
    if (m.statementBalance > 0 && m.nextDue.daysLeft <= 7) {
      alerts.push({
        type: m.nextDue.daysLeft <= 3 ? 'danger' : 'warn',
        title: `سداد كارت ${card.name} خلال ${m.nextDue.daysLeft === 0 ? 'اليوم' : `${m.nextDue.daysLeft} أيام`}`,
        desc: `المطلوب ${formatMoney(m.statementBalance, cur)} (الحد الأدنى ${formatMoney(m.minDue, cur)}) — لتجنب فائدة ${formatMoney(m.monthlyInterestIfCarried, cur)}`,
      });
    }
    if (m.utilization > 30) {
      alerts.push({
        type: m.utilization > 60 ? 'danger' : 'warn',
        title: `استهلاك ${card.name} مرتفع (${m.utilization.toFixed(0)}%)`,
        desc: `يفضل خفضه تحت 30% قبل قفل الكشف (${formatArabicDate(m.nextStatement.date)}) لحماية الـ i-Score.`,
      });
    }
  });

  if (!alerts.length) {
    alerts.push({
      type: 'ok',
      title: cards.length ? 'كل كروتك في الأمان' : 'حسابك جاهز وفاضي تماماً',
      desc: cards.length
        ? 'مفيش مواعيد سداد متأخرة أو نسب استهلاك مرتفعة حالياً.'
        : 'اضغط زر (+) في الأعلى عشان تضيف أول كريديت كارد وتبدأ المتابعة.',
    });
  }

  $('#homeAlerts').innerHTML = alerts
    .slice(0, 4)
    .map(
      (a) => `
      <div class="alert-item ${a.type}">
        <span class="alert-dot"></span>
        <div class="alert-body">
          <p class="alert-title">${esc(a.title)}</p>
          <p class="alert-desc">${esc(a.desc)}</p>
        </div>
      </div>`
    )
    .join('');

  if (cards.length === 0) {
    $('#homeCardsScroller').innerHTML = `
      <div class="panel" style="width:100%; text-align:center;">
        <p style="margin:0 0 10px; color:var(--ink-muted);">مفيش كروت مضافة لسه</p>
        <button class="btn btn-primary btn-sm" id="emptyAddCardBtn">+ أضف أول كارت</button>
      </div>`;
    $('#emptyAddCardBtn')?.addEventListener('click', () => openCardSheet());
  } else {
    $('#homeCardsScroller').innerHTML = cards.map((c) => renderCardVisual(c, false)).join('');
    $$('#homeCardsScroller .cc-visual').forEach((el) => {
      el.addEventListener('click', () => switchTab('cards'));
    });
  }

  const logs = [...(state.cardLogs || [])].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 5);
  $('#homeRecentActivity').innerHTML = logs.length
    ? logs
        .map((l) => {
          const card = state.cards.find((c) => c.id === l.cardId);
          const isPay = l.type === 'payment';
          return `
            <div class="tx-row">
              <div class="tx-info">
                <div class="tx-title">${esc(l.note || (isPay ? 'سداد كارت' : 'عملية شراء'))}</div>
                <div class="tx-meta">${esc(card ? card.name : 'كارت')} • ${esc(l.date || '')}</div>
              </div>
              <div class="tx-amount ${isPay ? 'income' : 'expense'} num">${isPay ? '+' : '−'}${esc(formatMoney(l.amount, cur))}</div>
            </div>`;
        })
        .join('')
    : `<div class="empty-state" style="padding:14px;"><p style="margin:0;">لا توجد حركات مسجلة بعد</p></div>`;
}

/* ==========================================================================
   2. صفحة الكروت
   ========================================================================== */
function renderCards() {
  const cur = state.settings.currency;
  const container = $('#cardsList');
  if (!state.cards.length) {
    container.innerHTML = `
      <div class="panel empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="5" width="20" height="14" rx="2.5"/><line x1="2" y1="10" x2="22" y2="10"/></svg>
        <p>حسابك فاضي — أضف كارتك عشان نحسبلك المواعيد والفوائد والأقساط تلقائياً.</p>
        <button class="btn btn-primary" id="cardsEmptyAdd">+ إضافة كارت جديد</button>
      </div>`;
    $('#cardsEmptyAdd')?.addEventListener('click', () => openCardSheet());
    return;
  }

  container.innerHTML = state.cards
    .map((card) => {
      const m = getCardMetrics(card);
      const badgeClass = m.utilLevel === 'danger' ? 'badge-danger' : m.utilLevel === 'warn' ? 'badge-warn' : 'badge-ok';
      const insts = card.installments || [];
      return `
        <div class="card-detail">
          ${renderCardVisual(card, true)}
          <div class="card-meta-grid">
            <div class="meta-box">
              <span class="meta-box-label">تاريخ قفل الكشف</span>
              <span class="meta-box-val">يوم ${card.statementDay} <small style="color:var(--ink-muted);">(${formatArabicDate(m.nextStatement.date)})</small></span>
            </div>
            <div class="meta-box">
              <span class="meta-box-label">آخر ميعاد سداد</span>
              <span class="meta-box-val">يوم ${card.dueDay} <small style="color:var(--ink-muted);">(${formatArabicDate(m.nextDue.date)})</small></span>
            </div>
            <div class="meta-box">
              <span class="meta-box-label">الحد الأدنى / فائدة شهرية</span>
              <span class="meta-box-val num">${esc(formatMoney(m.minDue, cur))} / ${card.monthlyInterest}%</span>
            </div>
            <div class="meta-box">
              <span class="meta-box-label">نسبة الاستهلاك / سماح اليوم</span>
              <span class="meta-box-val"><span class="badge ${badgeClass} num">${m.utilization.toFixed(0)}%</span> • ${m.estimatedGraceToday} يوم</span>
            </div>
          </div>

          <div class="card-actions-row">
            <button class="btn btn-primary btn-sm" data-act="pay" data-id="${esc(card.id)}">سداد دفعة</button>
            <button class="btn btn-gold btn-sm" data-act="buy" data-id="${esc(card.id)}">مصروف</button>
            <button class="btn btn-secondary btn-sm" data-act="ics" data-id="${esc(card.id)}" title="تنبيه للتقويم">📅</button>
            <button class="btn btn-secondary btn-sm" data-act="edit" data-id="${esc(card.id)}" title="تعديل">تعديل</button>
          </div>

          <div class="installment-list">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
              <strong style="font-size:12.5px;">الأقساط الجارية (${insts.length})</strong>
              <button class="section-action" data-act="add-inst" data-id="${esc(card.id)}">+ إضافة قسط</button>
            </div>
            ${
              insts.length
                ? insts
                    .map(
                      (i) => `
                  <div class="inst-row">
                    <span>${esc(i.title)} <small style="color:var(--ink-muted);">(${i.remainingMonths} شهر)</small></span>
                    <div style="display:flex; align-items:center; gap:8px;">
                      <strong class="num">${esc(formatMoney(i.monthly, cur))}</strong>
                      <button style="color:var(--danger); font-size:12px;" data-act="del-inst" data-id="${esc(card.id)}" data-inst="${esc(i.id)}">حذف</button>
                    </div>
                  </div>`
                    )
                    .join('')
                : `<div style="font-size:12px; color:var(--ink-muted);">لا توجد أقساط مسجلة على هذا الكارت</div>`
            }
          </div>
        </div>
      `;
    })
    .join('');

  $$('#cardsList [data-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const card = state.cards.find((c) => c.id === id);
      if (!card) return;
      const act = btn.dataset.act;
      if (act === 'pay') openLogSheet(card.id, 'payment');
      else if (act === 'buy') openLogSheet(card.id, 'purchase');
      else if (act === 'edit') openCardSheet(card);
      else if (act === 'add-inst') openInstallmentSheet(card.id);
      else if (act === 'ics') {
        exportCardsToCalendar([card], cur);
        showToast('تم تحميل تنبيه التقويم (.ics)');
      } else if (act === 'del-inst') {
        card.installments = (card.installments || []).filter((i) => i.id !== btn.dataset.inst);
        commit();
        showToast('تم حذف القسط');
      }
    });
  });
}

/* ==========================================================================
   3. الحاسبة
   ========================================================================== */
function updateCalcDisplay() {
  $('#calcDisplay').textContent = calcExpr;
}

function handleCalcKey(key) {
  if (key === 'C') {
    calcExpr = '0';
    $('#calcHistory').textContent = '';
    calcJustEvaluated = false;
  } else if (key === 'BS') {
    calcExpr = calcExpr.length > 1 ? calcExpr.slice(0, -1) : '0';
  } else if (key === '=') {
    try {
      const res = safeEvaluate(calcExpr);
      $('#calcHistory').textContent = `${calcExpr} =`;
      calcExpr = String(res);
      calcJustEvaluated = true;
    } catch (e) {
      showToast(e.message || 'خطأ في المعادلة');
    }
  } else {
    if (calcJustEvaluated && /[0-9.]/.test(key)) {
      calcExpr = key === '.' ? '0.' : key;
      calcJustEvaluated = false;
    } else if (calcExpr === '0' && /[0-9]/.test(key)) {
      calcExpr = key;
      calcJustEvaluated = false;
    } else {
      calcExpr += key;
      calcJustEvaluated = false;
    }
  }
  updateCalcDisplay();
}

function handleCalcFx(fx) {
  try {
    const val = safeEvaluate(calcExpr);
    let result = val;
    let label = '';
    if (fx === 'vat14') { result = val * 1.14; label = `${val} + 14% ضريبة =`; }
    else if (fx === 'disc10') { result = val * 0.9; label = `${val} − 10% خصم =`; }
    else if (fx === 'disc20') { result = val * 0.8; label = `${val} − 20% خصم =`; }
    else if (fx === 'min5') { result = Math.max(50, val * 0.05); label = `5% حد أدنى من ${val} =`; }
    $('#calcHistory').textContent = label;
    calcExpr = String(Math.round(result * 100) / 100);
    calcJustEvaluated = true;
    updateCalcDisplay();
  } catch {
    showToast('اكتب رقم صحيح الأول');
  }
}

function populateInterestCardPicker() {
  const select = $('#intCardPick');
  if (!select) return;
  const opts = [`<option value="">إدخال يدوي</option>`].concat(
    state.cards.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} — ${formatMoney(c.balance, state.settings.currency)}</option>`)
  );
  select.innerHTML = opts.join('');
}

function renderPayoffChart(minCurve, customCurve) {
  const w = 320, h = 135, pad = 16;
  const maxMonths = Math.max(minCurve.length, customCurve ? customCurve.length : 0, 2);
  const maxBal = Math.max(...minCurve, ...(customCurve || [0]), 1);
  const toPoints = (curve) =>
    curve
      .map((val, i) => `${(pad + (i / (maxMonths - 1)) * (w - pad * 2)).toFixed(1)},${(h - pad - (val / maxBal) * (h - pad * 2)).toFixed(1)}`)
      .join(' ');
  return `
    <div class="chart-box">
      <div class="chart-legend">
        <span><i class="legend-dot" style="background:var(--danger);"></i>الحد الأدنى فقط</span>
        ${customCurve ? `<span><i class="legend-dot" style="background:var(--ok);"></i>خطتك الشهرية</span>` : ''}
      </div>
      <svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto; display:block;">
        <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="var(--line-strong)" stroke-width="1"/>
        <polyline fill="none" stroke="var(--danger)" stroke-width="2.2" stroke-dasharray="5 4" points="${toPoints(minCurve)}"/>
        ${customCurve ? `<polyline fill="none" stroke="var(--ok)" stroke-width="2.6" points="${toPoints(customCurve)}"/>` : ''}
      </svg>
    </div>
  `;
}

function runInterestComparison() {
  const balance = Number($('#intBalance').value) || 0;
  if (balance <= 0) {
    $('#interestResult').innerHTML = '';
    return;
  }
  const cur = state.settings.currency;
  const monthlyRatePct = Number($('#intMonthlyRate').value) || 0;
  const minPct = Number($('#intMinPct').value) || 5;
  const fixedPayment = Number($('#intCustomPay').value) || 0;
  const sim = simulatePayoff({ balance, monthlyRatePct, minPct, fixedPayment });
  const minP = sim.minimumPlan, cusP = sim.customPlan;

  const customBlock =
    cusP && cusP.growsForever
      ? `<div class="alert-item danger" style="margin-top:10px;"><span class="alert-dot"></span><div class="alert-body"><p class="alert-title">الدفعة أقل من الفائدة الشهرية!</p><p class="alert-desc">زوّد الدفعة فوق ${formatMoney(balance * (monthlyRatePct / 100) + 100, cur)}.</p></div></div>`
      : cusP
      ? `
        <div class="result-banner">
          <div class="result-grid" style="margin-top:0;">
            <div class="result-metric"><span class="result-metric-label">مدة السداد</span><span class="result-metric-val ok">${cusP.months} شهر</span></div>
            <div class="result-metric"><span class="result-metric-label">إجمالي الفوائد</span><span class="result-metric-val num">${esc(formatMoney(cusP.totalInterest, cur))}</span></div>
            <div class="result-metric"><span class="result-metric-label">هتوفر فوائد</span><span class="result-metric-val ok num">${esc(formatMoney(sim.interestSaved, cur))}</span></div>
            <div class="result-metric"><span class="result-metric-label">الحد الأدنى فقط</span><span class="result-metric-val danger">${Number.isFinite(minP.months) ? `${minP.months} شهر` : '+120 شهر'}</span></div>
          </div>
        </div>
        ${renderPayoffChart(minP.curve, cusP.curve)}
      `
      : '';

  $('#interestResult').innerHTML = `${customBlock}
    <div style="margin-top:10px; font-size:12.5px; color:var(--ink-secondary);">
      • فخ الحد الأدنى: <strong>${minP.growsForever ? '+10 سنوات' : `${minP.months} شهر`}</strong> — فوائد <strong style="color:var(--danger);" class="num">${Number.isFinite(minP.totalInterest) ? esc(formatMoney(minP.totalInterest, cur)) : 'هائلة'}</strong>.
    </div>`;
}

function runInstallmentCalc() {
  const price = Number($('#instPrice').value) || 0;
  if (price <= 0) {
    $('#installmentResult').innerHTML = '';
    return;
  }
  const cur = state.settings.currency;
  const r = calculateInstallment({
    cashPrice: price,
    months: $('#instMonths').value,
    monthlyFlatRatePct: $('#instRate').value,
    adminFeePct: $('#instFee').value,
  });
  $('#installmentResult').innerHTML = `
    <div class="result-banner">
      <div class="result-grid" style="margin-top:0;">
        <div class="result-metric"><span class="result-metric-label">القسط الشهري</span><span class="result-metric-val ok num">${esc(formatMoney(r.monthlyPayment, cur))}</span></div>
        <div class="result-metric"><span class="result-metric-label">إجمالي المدفوع</span><span class="result-metric-val num">${esc(formatMoney(r.totalPaid, cur))}</span></div>
        <div class="result-metric"><span class="result-metric-label">الفرق عن الكاش</span><span class="result-metric-val gold num">+${esc(formatMoney(r.extraOverCash, cur))}</span></div>
        <div class="result-metric"><span class="result-metric-label">الفائدة الفعلية APR</span><span class="result-metric-val num">${r.effectiveAnnualPct}%</span></div>
      </div>
    </div>`;
}

function runUtilCalc() {
  const limit = Number($('#utilLimit').value) || 0;
  if (limit <= 0) {
    $('#utilResult').innerHTML = '';
    return;
  }
  const cur = state.settings.currency;
  const u = calculateUtilizationAdvice(limit, $('#utilBalance').value);
  const badgeClass = u.level === 'danger' ? 'badge-danger' : u.level === 'warn' ? 'badge-warn' : 'badge-ok';
  $('#utilResult').innerHTML = `
    <div class="result-banner">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <strong style="font-size:14.5px;">الاستهلاك: <span class="num">${u.utilizationPct}%</span></strong>
        <span class="badge ${badgeClass}">${esc(u.status)}</span>
      </div>
      <p style="margin:6px 0 8px; font-size:12.5px; color:var(--ink-secondary);">${esc(u.tip)}</p>
      <div class="result-grid" style="margin-top:0;">
        <div class="result-metric"><span class="result-metric-label">تحت 30%</span><span class="result-metric-val ok num">${u.payToReach30 > 0 ? `ادفع ${esc(formatMoney(u.payToReach30, cur))}` : 'تمام ✓'}</span></div>
        <div class="result-metric"><span class="result-metric-label">تحت 10%</span><span class="result-metric-val gold num">${u.payToReach10 > 0 ? `ادفع ${esc(formatMoney(u.payToReach10, cur))}` : 'ممتاز ✓'}</span></div>
      </div>
    </div>`;
}

/* ==========================================================================
   4. الأولويات و Money Manager
   ========================================================================== */
function renderAdvisorResults() {
  const cur = state.settings.currency;
  const a = analyzeSpendingAndPriorities(state);
  $('#advisorSummary').innerHTML = `
    <div class="result-grid" style="margin-top:0;">
      <div class="result-metric"><span class="result-metric-label">صافي الصرف الحر الآمن</span><span class="result-metric-val ok num">${esc(formatMoney(a.safeToSpend, cur))}</span></div>
      <div class="result-metric"><span class="result-metric-label">إجمالي الكشف القريب</span><span class="result-metric-val danger num">${esc(formatMoney(a.totalStatementDue, cur))}</span></div>
      <div class="result-metric"><span class="result-metric-label">الضروريات</span><span class="result-metric-val num">${a.needPct.toFixed(0)}%</span></div>
      <div class="result-metric"><span class="result-metric-label">الكماليات</span><span class="result-metric-val gold num">${a.wantPct.toFixed(0)}%</span></div>
    </div>
  `;
  $('#advisorPriorities').innerHTML = `
    <div class="section-head"><h2 class="section-title">ترتيب الأولويات الآن</h2></div>
    ${a.priorities
      .map(
        (p, idx) => `
      <div class="priority-card">
        <div class="priority-rank ${p.rankType === 'urgent' ? 'urgent' : p.rankType === 'gold' ? 'gold' : ''}">${idx + 1}</div>
        <div class="priority-body">
          <p class="priority-title">${esc(p.title)}</p>
          <p class="priority-desc">${esc(p.desc)}</p>
        </div>
        <div class="priority-amount num">${p.amount > 0 ? esc(formatMoney(p.amount, cur)) : ''}</div>
      </div>`
      )
      .join('')}
  `;
  $('#advisorCategories').innerHTML = a.categories.length
    ? a.categories
        .slice(0, 8)
        .map((c) => {
          const cls = c.pctOfExpense >= 28 ? 'high' : c.kind === 'want' ? 'want' : '';
          return `
            <div class="cat-row">
              <div class="cat-top">
                <span class="cat-name">${esc(c.name)} ${c.kind === 'want' ? '<span class="badge badge-gold">كماليات</span>' : c.kind === 'need' ? '<span class="badge badge-ok">ضروري</span>' : ''}</span>
                <span class="num"><strong>${esc(formatMoney(c.amount, cur))}</strong> <small style="color:var(--ink-muted);">(${c.pctOfExpense.toFixed(0)}%)</small></span>
              </div>
              <div class="cat-bar"><div class="cat-bar-fill ${cls}" style="width:${Math.min(100, c.pctOfExpense).toFixed(1)}%;"></div></div>
            </div>`;
        })
        .join('')
    : `<div class="empty-state" style="padding:14px;"><p style="margin:0;">ارفع ملف Money Manager ليظهر تحليل مصاريفك هنا</p></div>`;
}

function renderAdvisor() {
  $('#mmCountBadge').textContent = `${state.mmTransactions.length} حركة`;
  $('#advIncome').value = state.settings.monthlyIncome || '';
  $('#advEssentials').value = state.settings.fixedEssentials || '';
  $$('[data-strategy]').forEach((b) => b.classList.toggle('active', b.dataset.strategy === state.settings.strategy));
  renderAdvisorResults();
  renderTransactionsList();
}

function renderTransactionsList() {
  const cur = state.settings.currency;
  const q = ($('#txSearchInput')?.value || '').trim().toLowerCase();
  const filtered = state.mmTransactions
    .filter((tx) => (!q ? true : `${tx.category} ${tx.note} ${tx.account}`.toLowerCase().includes(q)))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, 40);

  $('#mmTransactionsList').innerHTML = filtered.length
    ? filtered
        .map(
          (tx) => `
          <div class="tx-row">
            <div class="tx-info">
              <div class="tx-title">${esc(tx.note || tx.category)}</div>
              <div class="tx-meta">${esc(tx.category)} • ${esc(tx.account)} • ${esc(tx.date)}</div>
            </div>
            <div class="tx-amount ${tx.type} num">${tx.type === 'income' ? '+' : tx.type === 'transfer' ? '⇄ ' : '−'}${esc(formatMoney(tx.amount, cur))}</div>
          </div>`
        )
        .join('')
    : `<div class="empty-state" style="padding:12px;"><p style="margin:0;">لا توجد معاملات مستوردة بعد</p></div>`;
}

/* ==========================================================================
   5. حسابي والإعدادات
   ========================================================================== */
function renderSettings() {
  $('#accountDisplayName').textContent = currentAccount ? currentAccount.displayName : '—';
  $('#accountUsername').textContent = currentAccount ? `@${currentAccount.username}` : '—';
  $('#currencySelect').value = state.settings.currency || 'EGP';
  $('#themeSelect').value = state.settings.theme || 'dark';
}

function renderAll() {
  applyTheme();
  renderHome();
  renderCards();
  populateInterestCardPicker();
  renderAdvisor();
  renderSettings();
}

/* ==========================================================================
   النوافذ المنبثقة (Bottom Sheets)
   ========================================================================== */
function openCardSheet(card = null) {
  const isEdit = Boolean(card);
  const c = card || {
    name: '', last4: '', theme: 'burgundy', limit: '', balance: 0, statementBalance: 0,
    statementDay: 25, dueDay: 15, graceDays: 55, monthlyInterest: 3.2, minPaymentPct: 5,
  };
  const themes = [
    { id: 'burgundy', bg: '#73182a' },
    { id: 'charcoal', bg: '#1e1f22' },
    { id: 'navy', bg: '#163557' },
    { id: 'emerald', bg: '#0e3b2e' },
    { id: 'bronze', bg: '#6f5027' },
  ];

  openSheet(`
    <div class="sheet-header">
      <h3 class="sheet-title">${isEdit ? 'تعديل بيانات الكارت' : 'إضافة كريديت كارد جديد'}</h3>
      <button class="icon-btn" id="sheetCloseBtn">✕</button>
    </div>
    <form id="cardForm">
      <div class="field-row">
        <div class="field"><label>اسم الكارت / البنك</label><input class="input" name="name" required placeholder="مثلاً CIB Titanium" value="${esc(c.name)}" /></div>
        <div class="field"><label>آخر 4 أرقام</label><input class="input num" name="last4" maxlength="4" inputmode="numeric" placeholder="4821" value="${esc(c.last4)}" /></div>
      </div>
      <div class="field">
        <label>لون الكارت</label>
        <div class="swatch-row">${themes.map((t) => `<button type="button" class="swatch ${c.theme === t.id ? 'active' : ''}" data-theme-pick="${t.id}" style="background:${t.bg};"></button>`).join('')}</div>
        <input type="hidden" name="theme" value="${esc(c.theme)}" />
      </div>
      <div class="field-row">
        <div class="field"><label>الحد الائتماني</label><input class="input num" name="limit" type="number" inputmode="decimal" required min="1" placeholder="مثلاً 30000" value="${esc(c.limit)}" /></div>
        <div class="field"><label>إجمالي الرصيد المستخدم</label><input class="input num" name="balance" type="number" inputmode="decimal" min="0" value="${c.balance}" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>مبلغ الكشف المستحق</label><input class="input num" name="statementBalance" type="number" inputmode="decimal" min="0" value="${c.statementBalance}" /></div>
        <div class="field"><label>فترة السماح (أيام)</label><input class="input num" name="graceDays" type="number" inputmode="numeric" value="${c.graceDays}" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>يوم قفل الكشف</label><input class="input num" name="statementDay" type="number" min="1" max="31" value="${c.statementDay}" /></div>
        <div class="field"><label>آخر يوم للسداد</label><input class="input num" name="dueDay" type="number" min="1" max="31" value="${c.dueDay}" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>الفائدة الشهرية (%)</label><input class="input num" name="monthlyInterest" type="number" step="0.1" min="0" value="${c.monthlyInterest}" /></div>
        <div class="field"><label>الحد الأدنى للسداد (%)</label><input class="input num" name="minPaymentPct" type="number" step="0.5" min="1" value="${c.minPaymentPct}" /></div>
      </div>
      <div style="display:flex; gap:8px; margin-top:6px;">
        <button type="submit" class="btn btn-primary" style="flex:1;">${isEdit ? 'حفظ التعديلات' : 'إضافة الكارت'}</button>
        ${isEdit ? `<button type="button" class="btn btn-danger" id="deleteCardBtn">حذف</button>` : ''}
      </div>
    </form>
  `);
  $('#sheetCloseBtn').onclick = closeSheet;
  $$('[data-theme-pick]').forEach((sw) => {
    sw.onclick = () => {
      $$('[data-theme-pick]').forEach((x) => x.classList.remove('active'));
      sw.classList.add('active');
      $('#cardForm [name="theme"]').value = sw.dataset.themePick;
    };
  });
  $('#deleteCardBtn')?.addEventListener('click', () => {
    if (confirm(`هل أنت متأكد من حذف كارت "${card.name}"؟`)) {
      state.cards = state.cards.filter((x) => x.id !== card.id);
      closeSheet();
      commit();
      showToast('تم حذف الكارت');
    }
  });
  $('#cardForm').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = {
      id: isEdit ? card.id : makeId('card'),
      name: String(fd.get('name')).trim(),
      bank: String(fd.get('name')).trim(),
      last4: String(fd.get('last4') || '').trim().slice(0, 4),
      theme: String(fd.get('theme') || 'burgundy'),
      limit: Number(fd.get('limit')) || 0,
      balance: Number(fd.get('balance')) || 0,
      statementBalance: Number(fd.get('statementBalance')) || 0,
      graceDays: Number(fd.get('graceDays')) || 55,
      statementDay: Math.min(31, Math.max(1, Number(fd.get('statementDay')) || 25)),
      dueDay: Math.min(31, Math.max(1, Number(fd.get('dueDay')) || 15)),
      monthlyInterest: Number(fd.get('monthlyInterest')) || 0,
      minPaymentPct: Number(fd.get('minPaymentPct')) || 5,
      installments: isEdit ? card.installments || [] : [],
    };
    state.cards = isEdit ? state.cards.map((x) => (x.id === card.id ? data : x)) : [...state.cards, data];
    closeSheet();
    commit();
    showToast(isEdit ? 'تم تحديث الكارت' : 'تم إضافة الكارت');
  };
}

function openLogSheet(defaultCardId = '', defaultType = 'payment', presetAmount = '') {
  if (!state.cards.length) {
    showToast('أضف أول كارت الأول');
    return openCardSheet();
  }
  const isPay = defaultType === 'payment';
  const todayStr = new Date().toISOString().slice(0, 10);
  openSheet(`
    <div class="sheet-header">
      <h3 class="sheet-title">${isPay ? 'تسجيل سداد دفعة' : 'تسجيل مصروف على كارت'}</h3>
      <button class="icon-btn" id="sheetCloseBtn">✕</button>
    </div>
    <form id="logForm">
      <div class="field"><label>الكارت</label><select class="select" name="cardId">${state.cards.map((c) => `<option value="${esc(c.id)}" ${c.id === defaultCardId ? 'selected' : ''}>${esc(c.name)} (${esc(c.last4 || '****')})</option>`).join('')}</select></div>
      <div class="field-row">
        <div class="field"><label>النوع</label><select class="select" name="type"><option value="payment" ${isPay ? 'selected' : ''}>سداد دفعة</option><option value="purchase" ${!isPay ? 'selected' : ''}>مصروف / شراء</option></select></div>
        <div class="field"><label>المبلغ</label><input class="input num" name="amount" type="number" step="0.01" min="0.01" required value="${esc(presetAmount)}" placeholder="0" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>التاريخ</label><input class="input" name="date" type="date" value="${todayStr}" /></div>
        <div class="field"><label>ملاحظة</label><input class="input" name="note" placeholder="${isPay ? 'مثلاً InstaPay' : 'مثلاً سوبر ماركت'}" /></div>
      </div>
      <button type="submit" class="btn btn-primary btn-block">حفظ الحركة</button>
    </form>
  `);
  $('#sheetCloseBtn').onclick = closeSheet;
  $('#logForm').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const card = state.cards.find((c) => c.id === fd.get('cardId'));
    const type = String(fd.get('type'));
    const amount = Number(fd.get('amount')) || 0;
    if (!card || amount <= 0) return;
    if (type === 'payment') {
      card.balance = Math.max(0, (Number(card.balance) || 0) - amount);
      card.statementBalance = Math.max(0, (Number(card.statementBalance) || 0) - amount);
    } else {
      card.balance = (Number(card.balance) || 0) + amount;
    }
    state.cardLogs.unshift({
      id: makeId('log'), cardId: card.id, type, amount,
      date: String(fd.get('date') || todayStr),
      note: String(fd.get('note') || (type === 'payment' ? 'سداد دفعة' : 'مصروف كارت')).trim(),
    });
    closeSheet();
    commit();
    showToast(type === 'payment' ? 'تم تسجيل السداد' : 'تم تسجيل المصروف');
  };
}

function openInstallmentSheet(cardId) {
  openSheet(`
    <div class="sheet-header"><h3 class="sheet-title">إضافة قسط جديد</h3><button class="icon-btn" id="sheetCloseBtn">✕</button></div>
    <form id="instForm">
      <div class="field"><label>وصف القسط</label><input class="input" name="title" required placeholder="مثلاً موبايل / جهاز" /></div>
      <div class="field-row">
        <div class="field"><label>القسط الشهري</label><input class="input num" name="monthly" type="number" min="1" required /></div>
        <div class="field"><label>الشهور المتبقية</label><input class="input num" name="remainingMonths" type="number" min="1" max="60" value="6" required /></div>
      </div>
      <button type="submit" class="btn btn-primary btn-block">إضافة القسط</button>
    </form>
  `);
  $('#sheetCloseBtn').onclick = closeSheet;
  $('#instForm').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const card = state.cards.find((c) => c.id === cardId);
    if (!card) return;
    card.installments = card.installments || [];
    card.installments.push({ id: makeId('inst'), title: String(fd.get('title')).trim(), monthly: Number(fd.get('monthly')) || 0, remainingMonths: Number(fd.get('remainingMonths')) || 1 });
    closeSheet();
    commit();
    showToast('تم إضافة القسط');
  };
}

function openPasteMmSheet() {
  openSheet(`
    <div class="sheet-header"><h3 class="sheet-title">لصق بيانات Money Manager</h3><button class="icon-btn" id="sheetCloseBtn">✕</button></div>
    <div class="field"><textarea id="mmPasteArea" class="textarea" placeholder="Date,Account,Category,Note,Amount,Income/Expense"></textarea></div>
    <button class="btn btn-primary btn-block" id="mmPasteSubmitBtn">استيراد وتحليل الآن</button>
  `);
  $('#sheetCloseBtn').onclick = closeSheet;
  $('#mmPasteSubmitBtn').onclick = () => {
    try {
      const txs = parseMoneyManagerText($('#mmPasteArea').value);
      state.mmTransactions = txs;
      state.lastImportDate = new Date().toISOString();
      closeSheet();
      commit();
      showToast(`تم استيراد ${txs.length} حركة بنجاح`);
    } catch (err) {
      showToast(err.message || 'تعذر قراءة النص');
    }
  };
}

function openChangePasswordSheet() {
  openSheet(`
    <div class="sheet-header"><h3 class="sheet-title">تغيير كلمة المرور / PIN</h3><button class="icon-btn" id="sheetCloseBtn">✕</button></div>
    <form id="cpForm">
      <div class="field"><label>كلمة المرور الحالية</label><input class="input" name="oldPass" type="password" required /></div>
      <div class="field-row">
        <div class="field"><label>كلمة المرور الجديدة</label><input class="input" name="newPass" type="password" minlength="4" required /></div>
        <div class="field"><label>تأكيد الجديدة</label><input class="input" name="newPass2" type="password" minlength="4" required /></div>
      </div>
      <button type="submit" class="btn btn-primary btn-block">تحديث وإعادة التشفير</button>
    </form>
  `);
  $('#sheetCloseBtn').onclick = closeSheet;
  $('#cpForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const oldPass = String(fd.get('oldPass'));
    const newPass = String(fd.get('newPass'));
    if (newPass !== String(fd.get('newPass2'))) return showToast('كلمة المرور الجديدة غير متطابقة');
    try {
      const res = await changeAccountPassword({ currentPassword: oldPass, newPassword: newPass, state });
      currentAccount = res.account;
      sessionKey = res.cryptoKey;
      closeSheet();
      showToast('تم تغيير كلمة المرور وإعادة تشفير بياناتك');
    } catch (err) {
      showToast(err.message || 'فشل تغيير كلمة المرور');
    }
  };
}

async function handleEncryptedRestoreFile(file, onSuccess) {
  if (!file) return;
  const rawText = await file.text();
  openSheet(`
    <div class="sheet-header"><h3 class="sheet-title">فك تشفير النسخة الاحتياطية</h3><button class="icon-btn" id="sheetCloseBtn">✕</button></div>
    <form id="restoreForm">
      <div class="field"><label>أدخل كلمة المرور الخاصة بهذه النسخة</label><input class="input" name="pass" type="password" required /></div>
      <button type="submit" class="btn btn-primary btn-block">استرجاع الحساب والبيانات</button>
    </form>
  `);
  $('#sheetCloseBtn').onclick = closeSheet;
  $('#restoreForm').onsubmit = async (e) => {
    e.preventDefault();
    const pass = String(new FormData(e.target).get('pass'));
    try {
      const res = await restoreEncryptedBackup(rawText, pass);
      closeSheet();
      onSuccess(res);
      showToast('تم استرجاع حسابك المشفّر بنجاح');
    } catch (err) {
      showToast(err.message || 'كلمة المرور غير صحيحة أو الملف تالف');
    }
  };
}

/* ==========================================================================
   ربط جميع الأحداث
   ========================================================================== */
function bindEvents() {
  // إنشاء حساب جديد
  $('#signupForm').onsubmit = async (e) => {
    e.preventDefault();
    setAuthError('');
    const displayName = $('#suName').value.trim();
    const username = $('#suUsername').value.trim();
    const password = $('#suPass').value;
    const password2 = $('#suPass2').value;
    if (password !== password2) return setAuthError('كلمتا المرور غير متطابقتين');
    try {
      const res = await createAccount({ displayName, username, password, initialState: createEmptyState() });
      enterApp(res);
      showToast(`أهلاً بيك يا ${res.account.displayName} — حسابك اتعمل ومشفّر 100%`);
    } catch (err) {
      setAuthError(err.message || 'تعذر إنشاء الحساب');
    }
  };

  // تسجيل الدخول / فتح القفل
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await unlockAccount({ password: $('#liPass').value, fallbackState: createEmptyState() });
      enterApp(res);
    } catch (err) {
      setAuthError(err.message || 'كلمة المرور غير صحيحة');
    }
  };

  $('#authRestoreBtn').onclick = () => $('#authRestoreFileInput').click();
  $('#authRestoreFileInput').onchange = (e) => {
    handleEncryptedRestoreFile(e.target.files?.[0], (res) => enterApp(res));
    e.target.value = '';
  };

  $('#authForgotResetBtn').onclick = () => {
    if (confirm('تحذير: ده هيمسح الحساب وكل البيانات المشفّرة نهائياً من الجهاز ده عشان تعمل حساب جديد. متأكد؟')) {
      wipeLocalAccount();
      showAuthScreen();
      showToast('تم مسح الحساب — تقدر تنشئ حساب جديد');
    }
  };

  // شريط التبويب + أزرار سريعة
  $$('.tab-btn').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
  $$('[data-go]').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.go)));
  $('#sheetBackdrop').addEventListener('click', (e) => { if (e.target.id === 'sheetBackdrop') closeSheet(); });
  $('#lockAppBtn').onclick = lockApp;
  $('#settingsLockBtn').onclick = lockApp;
  $('#changePassBtn').onclick = openChangePasswordSheet;

  $('#themeToggleBtn').onclick = () => {
    const order = ['dark', 'light', 'auto'];
    state.settings.theme = order[(order.indexOf(state.settings.theme || 'dark') + 1) % order.length];
    commit();
  };

  $('#quickAddCardBtn').onclick = () => openCardSheet();
  $('#addCardBtn').onclick = () => openCardSheet();
  $('#qaPayment').onclick = () => openLogSheet('', 'payment');
  $('#qaPurchase').onclick = () => openLogSheet('', 'purchase');
  $('#qaImport').onclick = () => switchTab('advisor');
  $('#qaCalendar').onclick = () => {
    if (!exportCardsToCalendar(state.cards, state.settings.currency)) showToast('أضف كارت أولاً');
    else showToast('تم تحميل تنبيه التقويم (.ics)');
  };

  // الحاسبة
  $$('[data-calc-tab]').forEach((btn) => {
    btn.onclick = () => {
      $$('[data-calc-tab]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      $$('.calc-pane').forEach((p) => (p.style.display = 'none'));
      $(`#calc-${btn.dataset.calcTab}`).style.display = 'block';
    };
  });
  $$('#calcPad .calc-key').forEach((k) => (k.onclick = () => handleCalcKey(k.dataset.key)));
  $$('[data-calc-fx]').forEach((c) => (c.onclick = () => handleCalcFx(c.dataset.calcFx)));
  $('#calcSendToCard').onclick = () => {
    try { openLogSheet('', 'purchase', Math.max(0, safeEvaluate(calcExpr)) || ''); } catch { showToast('احسب الرقم الأول'); }
  };
  $('#intCardPick').onchange = (e) => {
    const card = state.cards.find((c) => c.id === e.target.value);
    if (!card) return;
    $('#intBalance').value = card.balance;
    $('#intMonthlyRate').value = card.monthlyInterest;
    $('#intMinPct').value = card.minPaymentPct;
    runInterestComparison();
  };
  $('#runInterestCalc').onclick = runInterestComparison;
  $('#runInstallmentCalc').onclick = runInstallmentCalc;
  $('#runUtilCalc').onclick = runUtilCalc;

  // Money Manager
  const handleMmFile = async (file) => {
    if (!file) return;
    try {
      const txs = await importMoneyManagerFile(file);
      state.mmTransactions = txs;
      state.lastImportDate = new Date().toISOString();
      commit();
      showToast(`تم استيراد ${txs.length} حركة من Money Manager`);
    } catch (err) {
      showToast(err.message || 'تعذر قراءة الملف');
    }
  };
  $('#mmFileInput').onchange = (e) => { handleMmFile(e.target.files?.[0]); e.target.value = ''; };
  const dz = $('#mmDropZone');
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('dragover'); };
  dz.ondragleave = () => dz.classList.remove('dragover');
  dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('dragover'); handleMmFile(e.dataTransfer?.files?.[0]); };
  $('#mmPasteOpenBtn').onclick = openPasteMmSheet;

  $('#advIncome').oninput = (e) => { state.settings.monthlyIncome = Number(e.target.value) || 0; persistVault(); renderAdvisorResults(); renderHome(); };
  $('#advEssentials').oninput = (e) => { state.settings.fixedEssentials = Number(e.target.value) || 0; persistVault(); renderAdvisorResults(); renderHome(); };
  $$('[data-strategy]').forEach((b) => { b.onclick = () => { state.settings.strategy = b.dataset.strategy; commit(); }; });
  $('#txSearchInput').oninput = renderTransactionsList;
  $('#clearMmBtn').onclick = () => {
    if (state.mmTransactions.length && confirm('مسح كل المعاملات المستوردة؟')) {
      state.mmTransactions = [];
      commit();
      showToast('تم مسح المعاملات');
    }
  };

  // الإعدادات والحساب
  $('#currencySelect').onchange = (e) => { state.settings.currency = e.target.value; commit(); };
  $('#themeSelect').onchange = (e) => { state.settings.theme = e.target.value; commit(); };
  $('#exportCalendarAllBtn').onclick = () => {
    if (!exportCardsToCalendar(state.cards, state.settings.currency)) showToast('لا توجد كروت بعد');
    else showToast('تم تحميل ملف المواعيد (.ics)');
  };
  $('#exportBackupBtn').onclick = () => {
    try {
      downloadEncryptedBackup();
      showToast('تم تحميل النسخة الاحتياطية المشفّرة (.gemy.json)');
    } catch (err) {
      showToast(err.message);
    }
  };
  $('#importBackupBtn').onclick = () => $('#backupFileInput').click();
  $('#backupFileInput').onchange = (e) => {
    handleEncryptedRestoreFile(e.target.files?.[0], (res) => enterApp(res));
    e.target.value = '';
  };
  $('#resetAllBtn').onclick = () => {
    if (confirm('تحذير نهائي: سيتم حذف حسابك وكل بياناتك المشفّرة من هذا الجهاز. متأكد؟')) {
      wipeLocalAccount();
      sessionKey = null;
      currentAccount = null;
      state = createEmptyState();
      showAuthScreen();
      showToast('تم حذف الحساب وكل البيانات');
    }
  };
}

function registerSW() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js?v=2').then((reg) => reg.update()).catch(() => {});
  }
}

// نقطة البداية: دائماً اعرض شاشة الحساب (إنشاء أو فتح قفل) — صفر بيانات مكشوفة أو تجريبية
applyTheme();
bindEvents();
showAuthScreen();
registerSW();
