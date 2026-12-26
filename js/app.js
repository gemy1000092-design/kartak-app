/* ==========================================================================
   js/app.js — المنسّق الرئيسي لواجهة تطبيق كارتك (Controller & UI)
   ==========================================================================
   الملف ده بيربط بين كل الملفات اللي كتبناها:
   - storage.js      (حفظ البيانات)
   - calculator.js   (الحسابات المالية والآلة الحاسبة)
   - moneyManager.js (استيراد ملفات Money Manager)
   - advisor.js      (محرك أولويات الصرف والسداد)
   - icsExport.js    (تصدير مواعيد السداد لتقويم الآيفون)
   ========================================================================== */

import {
  loadState,
  saveState,
  createEmptyState,
  createSampleState,
  formatMoney,
  formatNumber,
  makeId,
  downloadJsonBackup,
} from './storage.js';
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

let state = loadState();
let currentTab = 'home';
let calcExpr = '0';
let calcJustEvaluated = false;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/** حماية النصوص قبل عرضها في HTML */
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** عرض إشعار سريع أعلى الشاشة */
let toastTimer;
function showToast(message) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

/** حفظ وإعادة رسم الواجهة الحالية */
function commit() {
  saveState(state);
  renderAll();
}

/* ==========================================================================
   المظهر (Light / Dark / Auto)
   ========================================================================== */
function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.settings.theme || 'auto');
}

/* ==========================================================================
   إدارة التبويبات السفلية
   ========================================================================== */
const HEADER_META = {
  home: { title: 'كارتك', sub: 'ملخصك المالي الشخصي' },
  cards: { title: 'كروت الائتمان', sub: 'المواعيد والفوائد والأقساط' },
  calc: { title: 'الحاسبة الذكية', sub: 'احسب الفائدة والتقسيط والـ i-Score' },
  advisor: { title: 'الأولويات', sub: 'تحليل الصرف من Money Manager' },
  settings: { title: 'الإعدادات', sub: 'النسخ الاحتياطي وتسطيب الآيفون' },
};

function switchTab(tab) {
  currentTab = tab;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
  $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const meta = HEADER_META[tab] || HEADER_META.home;
  $('#headerTitle').textContent = meta.title;
  $('#headerSubtitle').textContent = meta.sub;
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
  const pillClass = m.statementBalance > 0 && m.nextDue.daysLeft <= 3 ? 'urgent' : m.statementBalance > 0 && m.nextDue.daysLeft <= 7 ? 'soon' : '';

  return `
    <div class="cc-visual cc-theme-${esc(card.theme || 'emerald')} ${fullWidth ? 'full' : ''}" data-card-id="${esc(card.id)}">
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
   1. رسم الصفحة الرئيسية (Home)
   ========================================================================== */
function renderHome() {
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

  // التنبيهات الذكية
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
      title: cards.length ? 'كل كروتك في الأمان' : 'أضف أول كارت لبدء المتابعة',
      desc: cards.length
        ? 'مفيش مواعيد سداد متأخرة أو نسب استهلاك مرتفعة حالياً.'
        : 'اضغط زر (+) في الأعلى عشان تضيف بيانات الكريديت كارد بتاعتك.',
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

  // شريط الكروت الأفقي
  if (cards.length === 0) {
    $('#homeCardsScroller').innerHTML = `
      <div class="panel" style="width:100%; text-align:center;">
        <p style="margin:0 0 10px; color:var(--ink-muted);">لسه مأضفتش كروت ائتمان</p>
        <button class="btn btn-primary btn-sm" id="emptyAddCardBtn">+ أضف أول كارت</button>
      </div>`;
    $('#emptyAddCardBtn')?.addEventListener('click', () => openCardSheet());
  } else {
    $('#homeCardsScroller').innerHTML = cards.map((c) => renderCardVisual(c, false)).join('');
    $$('#homeCardsScroller .cc-visual').forEach((el) => {
      el.addEventListener('click', () => switchTab('cards'));
    });
  }

  // آخر حركات الكروت
  const logs = [...(state.cardLogs || [])].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 5);
  if (!logs.length) {
    $('#homeRecentActivity').innerHTML = `<div class="empty-state" style="padding:14px;"><p style="margin:0;">لا توجد حركات مسجلة بعد</p></div>`;
  } else {
    $('#homeRecentActivity').innerHTML = logs
      .map((l) => {
        const card = state.cards.find((c) => c.id === l.cardId);
        const isPay = l.type === 'payment';
        return `
          <div class="tx-row">
            <div class="tx-info">
              <div class="tx-title">${esc(l.note || (isPay ? 'سداد كارت' : 'عملية شراء'))}</div>
              <div class="tx-meta">${esc(card ? card.name : 'كارت محذوف')} • ${esc(l.date || '')}</div>
            </div>
            <div class="tx-amount ${isPay ? 'income' : 'expense'} num">${isPay ? '+' : '−'}${esc(formatMoney(l.amount, cur))}</div>
          </div>`;
      })
      .join('');
  }
}

/* ==========================================================================
   2. رسم صفحة الكروت (Cards)
   ========================================================================== */
function renderCards() {
  const cur = state.settings.currency;
  const container = $('#cardsList');
  if (!state.cards.length) {
    container.innerHTML = `
      <div class="panel empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="5" width="20" height="14" rx="2.5"/><line x1="2" y1="10" x2="22" y2="10"/></svg>
        <p>مفيش كروت مضافة حالياً. أضف كارتك عشان نحسبلك المواعيد والفوائد بدقة.</p>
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
        showToast('تم تحميل تنبيه التقويم (.ics) — افتحه لإضافته للآيفون');
      } else if (act === 'del-inst') {
        card.installments = (card.installments || []).filter((i) => i.id !== btn.dataset.inst);
        commit();
        showToast('تم حذف القسط');
      }
    });
  });
}

/* ==========================================================================
   3. رسم الحاسبة المالية (Calculator)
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
  const w = 320;
  const h = 135;
  const pad = 16;
  const maxMonths = Math.max(minCurve.length, customCurve ? customCurve.length : 0, 2);
  const maxBal = Math.max(...minCurve, ...(customCurve || [0]), 1);

  const toPoints = (curve) =>
    curve
      .map((val, i) => {
        const x = pad + (i / (maxMonths - 1)) * (w - pad * 2);
        const y = h - pad - (val / maxBal) * (h - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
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
      <div style="display:flex; justify-content:space-between; font-size:11px; color:var(--ink-muted); margin-top:2px;">
        <span>الآن</span>
        <span>${maxMonths - 1} شهر</span>
      </div>
    </div>
  `;
}

function runInterestComparison() {
  const cur = state.settings.currency;
  const balance = Number($('#intBalance').value) || 0;
  const monthlyRatePct = Number($('#intMonthlyRate').value) || 0;
  const minPct = Number($('#intMinPct').value) || 5;
  const fixedPayment = Number($('#intCustomPay').value) || 0;

  const sim = simulatePayoff({ balance, monthlyRatePct, minPct, fixedPayment });
  const minP = sim.minimumPlan;
  const cusP = sim.customPlan;

  const customBlock =
    cusP && cusP.growsForever
      ? `<div class="alert-item danger" style="margin-top:10px;"><span class="alert-dot"></span><div class="alert-body"><p class="alert-title">الدفعة أقل من الفائدة الشهرية!</p><p class="alert-desc">لو دفعت المبلغ ده الدين مش هيخلص أبداً. زوّد الدفعة فوق ${formatMoney(balance * (monthlyRatePct / 100) + 100, cur)}.</p></div></div>`
      : cusP
      ? `
        <div class="result-banner">
          <div style="font-size:13px; font-weight:700; color:var(--primary);">
            لو دفعت <span class="num">${esc(formatMoney(fixedPayment, cur))}</span> شهرياً:
          </div>
          <div class="result-grid">
            <div class="result-metric">
              <span class="result-metric-label">مدة السداد</span>
              <span class="result-metric-val ok">${cusP.months} شهر</span>
            </div>
            <div class="result-metric">
              <span class="result-metric-label">إجمالي الفوائد</span>
              <span class="result-metric-val num">${esc(formatMoney(cusP.totalInterest, cur))}</span>
            </div>
            <div class="result-metric">
              <span class="result-metric-label">هتوفر فوائد</span>
              <span class="result-metric-val ok num">${esc(formatMoney(sim.interestSaved, cur))}</span>
            </div>
            <div class="result-metric">
              <span class="result-metric-label">الحد الأدنى فقط</span>
              <span class="result-metric-val danger">${Number.isFinite(minP.months) ? `${minP.months} شهر` : '+120 شهر'}</span>
            </div>
          </div>
        </div>
        ${renderPayoffChart(minP.curve, cusP.curve)}
      `
      : '';

  $('#interestResult').innerHTML = `
    ${customBlock}
    <div style="margin-top:10px; font-size:12.5px; color:var(--ink-secondary); line-height:1.6;">
      • فخ الحد الأدنى فقط: هتفضل تسدد <strong>${minP.growsForever ? 'أكثر من 10 سنوات' : `${minP.months} شهر`}</strong> وهتدفع فوائد إضافية <strong style="color:var(--danger);" class="num">${Number.isFinite(minP.totalInterest) ? esc(formatMoney(minP.totalInterest, cur)) : 'هائلة'}</strong>.
      <br>• السداد الكامل قبل ميعاد الاستحقاق: <strong style="color:var(--ok);">0 فائدة!</strong>
    </div>
  `;
}

function runInstallmentCalc() {
  const cur = state.settings.currency;
  const r = calculateInstallment({
    cashPrice: $('#instPrice').value,
    months: $('#instMonths').value,
    monthlyFlatRatePct: $('#instRate').value,
    adminFeePct: $('#instFee').value,
  });

  const verdict =
    r.extraOverCash === 0
      ? 'صفقة ممتازة! تقسيط بدون فوائد أو رسوم — استفيد بالسيولة الكاش.'
      : r.effectiveAnnualPct > 35
      ? `الفائدة الفعلية السنوية مرتفعة (${r.effectiveAnnualPct}%). لو تقدر تشتري كاش أو تدفع مقدم أكبر هتوفر كتير.`
      : `الفائدة الفعلية السنوية ${r.effectiveAnnualPct}% — قارنها بعائد مدخراتك قبل ما تقرر.`;

  $('#installmentResult').innerHTML = `
    <div class="result-banner">
      <div class="result-grid" style="margin-top:0;">
        <div class="result-metric">
          <span class="result-metric-label">القسط الشهري</span>
          <span class="result-metric-val ok num">${esc(formatMoney(r.monthlyPayment, cur))}</span>
        </div>
        <div class="result-metric">
          <span class="result-metric-label">إجمالي المدفوع</span>
          <span class="result-metric-val num">${esc(formatMoney(r.totalPaid, cur))}</span>
        </div>
        <div class="result-metric">
          <span class="result-metric-label">الفرق عن الكاش</span>
          <span class="result-metric-val gold num">+${esc(formatMoney(r.extraOverCash, cur))} (${r.extraPct.toFixed(1)}%)</span>
        </div>
        <div class="result-metric">
          <span class="result-metric-label">الفائدة الفعلية (APR)</span>
          <span class="result-metric-val ${r.effectiveAnnualPct > 35 ? 'danger' : ''} num">${r.effectiveAnnualPct}%</span>
        </div>
      </div>
      <p style="margin:10px 0 0; font-size:12.5px; color:var(--ink-secondary);">${esc(verdict)}</p>
    </div>
  `;
}

function runUtilCalc() {
  const cur = state.settings.currency;
  const u = calculateUtilizationAdvice($('#utilLimit').value, $('#utilBalance').value);
  const badgeClass = u.level === 'danger' ? 'badge-danger' : u.level === 'warn' ? 'badge-warn' : 'badge-ok';

  $('#utilResult').innerHTML = `
    <div class="result-banner">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <strong style="font-size:15px;">نسبة الاستهلاك: <span class="num">${u.utilizationPct}%</span></strong>
        <span class="badge ${badgeClass}">${esc(u.status)}</span>
      </div>
      <p style="margin:6px 0 10px; font-size:12.5px; color:var(--ink-secondary);">${esc(u.tip)}</p>
      <div class="result-grid" style="margin-top:0;">
        <div class="result-metric">
          <span class="result-metric-label">عشان تنزل تحت 30%</span>
          <span class="result-metric-val ok num">${u.payToReach30 > 0 ? `ادفع ${esc(formatMoney(u.payToReach30, cur))}` : 'أنت تمام ✓'}</span>
        </div>
        <div class="result-metric">
          <span class="result-metric-label">عشان توصل للأفضل (10%)</span>
          <span class="result-metric-val gold num">${u.payToReach10 > 0 ? `ادفع ${esc(formatMoney(u.payToReach10, cur))}` : 'ممتاز ✓'}</span>
        </div>
      </div>
    </div>
  `;
}

/* ==========================================================================
   4. رسم صفحة الأولويات و Money Manager (Advisor)
   ========================================================================== */
function renderAdvisor() {
  const cur = state.settings.currency;
  const a = analyzeSpendingAndPriorities(state);

  $('#mmCountBadge').textContent = `${state.mmTransactions.length} حركة`;
  $('#advIncome').value = state.settings.monthlyIncome || '';
  $('#advEssentials').value = state.settings.fixedEssentials || '';

  $$('[data-strategy]').forEach((b) => {
    b.classList.toggle('active', b.dataset.strategy === state.settings.strategy);
  });

  $('#advisorSummary').innerHTML = `
    <div class="result-grid" style="margin-top:0;">
      <div class="result-metric">
        <span class="result-metric-label">صافي الصرف الحر الآمن</span>
        <span class="result-metric-val ok num">${esc(formatMoney(a.safeToSpend, cur))}</span>
      </div>
      <div class="result-metric">
        <span class="result-metric-label">إجمالي الكشف القريب</span>
        <span class="result-metric-val danger num">${esc(formatMoney(a.totalStatementDue, cur))}</span>
      </div>
      <div class="result-metric">
        <span class="result-metric-label">الضروريات (Money Manager)</span>
        <span class="result-metric-val num">${a.needPct.toFixed(0)}%</span>
      </div>
      <div class="result-metric">
        <span class="result-metric-label">الكماليات والرفاهية</span>
        <span class="result-metric-val gold num">${a.wantPct.toFixed(0)}%</span>
      </div>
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

  if (!a.categories.length) {
    $('#advisorCategories').innerHTML = `<div class="empty-state" style="padding:14px;"><p style="margin:0;">استورد ملف Money Manager أو اضغط "جرّب ببيانات تجريبية"</p></div>`;
  } else {
    $('#advisorCategories').innerHTML = a.categories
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
      .join('');
  }

  renderTransactionsList();
}

function renderTransactionsList() {
  const cur = state.settings.currency;
  const q = ($('#txSearchInput')?.value || '').trim().toLowerCase();
  const filtered = state.mmTransactions
    .filter((tx) => {
      if (!q) return true;
      return `${tx.category} ${tx.note} ${tx.account}`.toLowerCase().includes(q);
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, 30);

  if (!filtered.length) {
    $('#mmTransactionsList').innerHTML = `<div class="empty-state" style="padding:12px;"><p style="margin:0;">لا توجد معاملات مطابقة</p></div>`;
    return;
  }

  $('#mmTransactionsList').innerHTML = filtered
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
    .join('');
}

/* ==========================================================================
   5. رسم صفحة الإعدادات
   ========================================================================== */
function renderSettings() {
  $('#currencySelect').value = state.settings.currency || 'EGP';
  $('#themeSelect').value = state.settings.theme || 'auto';
}

/* ==========================================================================
   إعادة رسم شاملة ذكية
   ========================================================================== */
function renderAll() {
  applyTheme();
  renderHome();
  renderCards();
  populateInterestCardPicker();
  renderAdvisor();
  renderSettings();
}

/* ==========================================================================
   نوافذ الإدخال (Bottom Sheet Forms)
   ========================================================================== */
function openCardSheet(card = null) {
  const isEdit = Boolean(card);
  const c = card || {
    name: '',
    bank: '',
    last4: '',
    theme: 'emerald',
    limit: 30000,
    balance: 0,
    statementBalance: 0,
    statementDay: 25,
    dueDay: 15,
    graceDays: 55,
    monthlyInterest: 3.2,
    minPaymentPct: 5,
    lateFee: 150,
  };

  const themes = [
    { id: 'emerald', bg: '#0e3b2e' },
    { id: 'charcoal', bg: '#222725' },
    { id: 'navy', bg: '#163557' },
    { id: 'burgundy', bg: '#62202d' },
    { id: 'bronze', bg: '#6f5027' },
  ];

  openSheet(`
    <div class="sheet-header">
      <h3 class="sheet-title">${isEdit ? 'تعديل بيانات الكارت' : 'إضافة كريديت كارد جديد'}</h3>
      <button class="icon-btn" id="sheetCloseBtn" aria-label="إغلاق">✕</button>
    </div>
    <form id="cardForm">
      <div class="field-row">
        <div class="field">
          <label>اسم الكارت / البنك</label>
          <input class="input" name="name" required placeholder="مثلاً CIB Titanium" value="${esc(c.name)}" />
        </div>
        <div class="field">
          <label>آخر 4 أرقام</label>
          <input class="input num" name="last4" maxlength="4" inputmode="numeric" placeholder="4821" value="${esc(c.last4)}" />
        </div>
      </div>
      <div class="field">
        <label>لون الكارت</label>
        <div class="swatch-row">
          ${themes.map((t) => `<button type="button" class="swatch ${c.theme === t.id ? 'active' : ''}" data-theme-pick="${t.id}" style="background:${t.bg};"></button>`).join('')}
        </div>
        <input type="hidden" name="theme" value="${esc(c.theme)}" />
      </div>
      <div class="field-row">
        <div class="field">
          <label>الحد الائتماني (Limit)</label>
          <input class="input num" name="limit" type="number" inputmode="decimal" required min="1" value="${c.limit}" />
        </div>
        <div class="field">
          <label>إجمالي الرصيد المستخدم</label>
          <input class="input num" name="balance" type="number" inputmode="decimal" min="0" value="${c.balance}" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>مبلغ الكشف المستحق</label>
          <input class="input num" name="statementBalance" type="number" inputmode="decimal" min="0" value="${c.statementBalance}" />
        </div>
        <div class="field">
          <label>فترة السماح (أيام)</label>
          <input class="input num" name="graceDays" type="number" inputmode="numeric" value="${c.graceDays}" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>يوم قفل الكشف</label>
          <input class="input num" name="statementDay" type="number" min="1" max="31" value="${c.statementDay}" />
        </div>
        <div class="field">
          <label>آخر يوم للسداد</label>
          <input class="input num" name="dueDay" type="number" min="1" max="31" value="${c.dueDay}" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>الفائدة الشهرية (%)</label>
          <input class="input num" name="monthlyInterest" type="number" step="0.1" min="0" value="${c.monthlyInterest}" />
        </div>
        <div class="field">
          <label>الحد الأدنى للسداد (%)</label>
          <input class="input num" name="minPaymentPct" type="number" step="0.5" min="1" value="${c.minPaymentPct}" />
        </div>
      </div>
      <div style="display:flex; gap:8px; margin-top:6px;">
        <button type="submit" class="btn btn-primary" style="flex:1;">${isEdit ? 'حفظ التعديلات' : 'إضافة الكارت'}</button>
        ${isEdit ? `<button type="button" class="btn btn-danger" id="deleteCardBtn">حذف</button>` : ''}
      </div>
    </form>
  `);

  $('#sheetCloseBtn').addEventListener('click', closeSheet);
  $$('[data-theme-pick]').forEach((sw) => {
    sw.addEventListener('click', () => {
      $$('[data-theme-pick]').forEach((x) => x.classList.remove('active'));
      sw.classList.add('active');
      $('#cardForm [name="theme"]').value = sw.dataset.themePick;
    });
  });

  $('#deleteCardBtn')?.addEventListener('click', () => {
    if (confirm(`هل أنت متأكد من حذف كارت "${card.name}"؟`)) {
      state.cards = state.cards.filter((x) => x.id !== card.id);
      closeSheet();
      commit();
      showToast('تم حذف الكارت');
    }
  });

  $('#cardForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = {
      id: isEdit ? card.id : makeId('card'),
      name: String(fd.get('name')).trim(),
      bank: String(fd.get('name')).trim(),
      last4: String(fd.get('last4') || '').trim().slice(0, 4),
      theme: String(fd.get('theme') || 'emerald'),
      limit: Number(fd.get('limit')) || 0,
      balance: Number(fd.get('balance')) || 0,
      statementBalance: Number(fd.get('statementBalance')) || 0,
      graceDays: Number(fd.get('graceDays')) || 55,
      statementDay: Math.min(31, Math.max(1, Number(fd.get('statementDay')) || 25)),
      dueDay: Math.min(31, Math.max(1, Number(fd.get('dueDay')) || 15)),
      monthlyInterest: Number(fd.get('monthlyInterest')) || 0,
      minPaymentPct: Number(fd.get('minPaymentPct')) || 5,
      lateFee: isEdit ? card.lateFee || 150 : 150,
      installments: isEdit ? card.installments || [] : [],
    };
    if (isEdit) {
      state.cards = state.cards.map((x) => (x.id === card.id ? data : x));
    } else {
      state.cards.push(data);
    }
    closeSheet();
    commit();
    showToast(isEdit ? 'تم تحديث بيانات الكارت' : 'تم إضافة الكارت بنجاح');
  });
}

function openLogSheet(defaultCardId = '', defaultType = 'payment', presetAmount = '') {
  if (!state.cards.length) {
    showToast('أضف كارت أولاً عشان تسجل عليه حركة');
    openCardSheet();
    return;
  }
  const isPay = defaultType === 'payment';
  const todayStr = new Date().toISOString().slice(0, 10);

  openSheet(`
    <div class="sheet-header">
      <h3 class="sheet-title">${isPay ? 'تسجيل سداد دفعة' : 'تسجيل مصروف على كارت'}</h3>
      <button class="icon-btn" id="sheetCloseBtn">✕</button>
    </div>
    <form id="logForm">
      <div class="field">
        <label>الكارت</label>
        <select class="select" name="cardId" required>
          ${state.cards.map((c) => `<option value="${esc(c.id)}" ${c.id === defaultCardId ? 'selected' : ''}>${esc(c.name)} (${esc(c.last4 || '****')})</option>`).join('')}
        </select>
      </div>
      <div class="field-row">
        <div class="field">
          <label>النوع</label>
          <select class="select" name="type">
            <option value="payment" ${isPay ? 'selected' : ''}>سداد دفعة</option>
            <option value="purchase" ${!isPay ? 'selected' : ''}>مصروف / شراء</option>
          </select>
        </div>
        <div class="field">
          <label>المبلغ</label>
          <input class="input num" name="amount" type="number" inputmode="decimal" step="0.01" min="0.01" required value="${esc(presetAmount)}" placeholder="0" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>التاريخ</label>
          <input class="input" name="date" type="date" value="${todayStr}" />
        </div>
        <div class="field">
          <label>ملاحظة</label>
          <input class="input" name="note" placeholder="${isPay ? 'مثلاً سداد عبر InstaPay' : 'مثلاً سوبر ماركت'}" />
        </div>
      </div>
      <button type="submit" class="btn btn-primary btn-block">حفظ الحركة</button>
    </form>
  `);

  $('#sheetCloseBtn').addEventListener('click', closeSheet);
  $('#logForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const cardId = String(fd.get('cardId'));
    const type = String(fd.get('type'));
    const amount = Number(fd.get('amount')) || 0;
    const card = state.cards.find((c) => c.id === cardId);
    if (!card || amount <= 0) return;

    if (type === 'payment') {
      card.balance = Math.max(0, (Number(card.balance) || 0) - amount);
      card.statementBalance = Math.max(0, (Number(card.statementBalance) || 0) - amount);
    } else {
      card.balance = (Number(card.balance) || 0) + amount;
    }

    state.cardLogs.unshift({
      id: makeId('log'),
      cardId,
      type,
      amount,
      date: String(fd.get('date') || todayStr),
      note: String(fd.get('note') || (type === 'payment' ? 'سداد دفعة' : 'مصروف كارت')).trim(),
    });

    closeSheet();
    commit();
    showToast(type === 'payment' ? 'تم تسجيل السداد وتحديث الرصيد' : 'تم تسجيل المصروف وتحديث الرصيد');
  });
}

function openInstallmentSheet(cardId) {
  openSheet(`
    <div class="sheet-header">
      <h3 class="sheet-title">إضافة قسط جديد للكارت</h3>
      <button class="icon-btn" id="sheetCloseBtn">✕</button>
    </div>
    <form id="instForm">
      <div class="field">
        <label>وصف القسط</label>
        <input class="input" name="title" required placeholder="مثلاً تكييف / موبايل" />
      </div>
      <div class="field-row">
        <div class="field">
          <label>القسط الشهري</label>
          <input class="input num" name="monthly" type="number" inputmode="decimal" min="1" required placeholder="1500" />
        </div>
        <div class="field">
          <label>الشهور المتبقية</label>
          <input class="input num" name="remainingMonths" type="number" inputmode="numeric" min="1" max="60" required value="6" />
        </div>
      </div>
      <button type="submit" class="btn btn-primary btn-block">إضافة القسط</button>
    </form>
  `);
  $('#sheetCloseBtn').addEventListener('click', closeSheet);
  $('#instForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const card = state.cards.find((c) => c.id === cardId);
    if (!card) return;
    card.installments = card.installments || [];
    card.installments.push({
      id: makeId('inst'),
      title: String(fd.get('title')).trim(),
      monthly: Number(fd.get('monthly')) || 0,
      remainingMonths: Number(fd.get('remainingMonths')) || 1,
    });
    closeSheet();
    commit();
    showToast('تم إضافة القسط');
  });
}

function openPasteMmSheet() {
  openSheet(`
    <div class="sheet-header">
      <h3 class="sheet-title">لصق بيانات Money Manager</h3>
      <button class="icon-btn" id="sheetCloseBtn">✕</button>
    </div>
    <p style="font-size:12.5px; color:var(--ink-secondary); margin-top:0;">
      تقدر تنسخ صفوف من Excel أو Google Sheets أو ملف CSV/TSV وتلصقها هنا مباشرة.
    </p>
    <div class="field">
      <textarea id="mmPasteArea" class="textarea" placeholder="Date,Account,Category,Note,Amount,Income/Expense&#10;2026-12-01,Cash,Food,غداء,250,Expense"></textarea>
    </div>
    <button class="btn btn-primary btn-block" id="mmPasteSubmitBtn">استيراد وتحليل الآن</button>
  `);
  $('#sheetCloseBtn').addEventListener('click', closeSheet);
  $('#mmPasteSubmitBtn').addEventListener('click', () => {
    try {
      const txs = parseMoneyManagerText($('#mmPasteArea').value);
      state.mmTransactions = txs;
      state.lastImportDate = new Date().toISOString();
      closeSheet();
      commit();
      showToast(`تم استيراد ${txs.length} حركة وتحليل الأولويات!`);
    } catch (err) {
      showToast(err.message || 'تعذر قراءة النص');
    }
  });
}

/* ==========================================================================
   ربط جميع الأحداث (Event Listeners)
   ========================================================================== */
function bindEvents() {
  // شريط التبويب السفلي + روابط داخلية
  $$('.tab-btn').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
  $$('[data-go]').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.go)));

  // إغلاق النافذة السفلية عند الضغط بالخارج
  $('#sheetBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'sheetBackdrop') closeSheet();
  });

  // تبديل المظهر من الهيدر
  $('#themeToggleBtn').addEventListener('click', () => {
    const order = ['auto', 'light', 'dark'];
    const idx = order.indexOf(state.settings.theme || 'auto');
    state.settings.theme = order[(idx + 1) % order.length];
    commit();
    showToast(`المظهر: ${state.settings.theme === 'dark' ? 'داكن' : state.settings.theme === 'light' ? 'فاتح' : 'تلقائي'}`);
  });

  // أزرار الإضافة السريعة
  $('#quickAddCardBtn').addEventListener('click', () => openCardSheet());
  $('#addCardBtn').addEventListener('click', () => openCardSheet());
  $('#qaPayment').addEventListener('click', () => openLogSheet('', 'payment'));
  $('#qaPurchase').addEventListener('click', () => openLogSheet('', 'purchase'));
  $('#qaImport').addEventListener('click', () => switchTab('advisor'));
  $('#qaCalendar').addEventListener('click', () => {
    if (!exportCardsToCalendar(state.cards, state.settings.currency)) {
      showToast('أضف كارت أولاً عشان تصدّر ميعاد سداده');
    } else {
      showToast('تم تحميل ملف مواعيد التقويم (.ics)');
    }
  });

  // تبويبات الحاسبة الداخلية
  $$('[data-calc-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('[data-calc-tab]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      $$('.calc-pane').forEach((p) => (p.style.display = 'none'));
      $(`#calc-${btn.dataset.calcTab}`).style.display = 'block';
    });
  });

  // مفاتيح الآلة الحاسبة السريعة
  $$('#calcPad .calc-key').forEach((k) => k.addEventListener('click', () => handleCalcKey(k.dataset.key)));
  $$('[data-calc-fx]').forEach((c) => c.addEventListener('click', () => handleCalcFx(c.dataset.calcFx)));
  $('#calcSendToCard').addEventListener('click', () => {
    try {
      const val = Math.max(0, safeEvaluate(calcExpr));
      openLogSheet('', 'purchase', val > 0 ? Math.round(val * 100) / 100 : '');
    } catch {
      showToast('احسب الرقم الأول');
    }
  });

  // اختيار كارت في حاسبة الفائدة
  $('#intCardPick').addEventListener('change', (e) => {
    const card = state.cards.find((c) => c.id === e.target.value);
    if (!card) return;
    $('#intBalance').value = card.balance;
    $('#intMonthlyRate').value = card.monthlyInterest;
    $('#intMinPct').value = card.minPaymentPct;
    runInterestComparison();
  });
  $('#runInterestCalc').addEventListener('click', runInterestComparison);
  $('#runInstallmentCalc').addEventListener('click', runInstallmentCalc);
  $('#runUtilCalc').addEventListener('click', runUtilCalc);

  // استيراد Money Manager
  const handleFile = async (file) => {
    if (!file) return;
    try {
      const txs = await importMoneyManagerFile(file);
      state.mmTransactions = txs;
      state.lastImportDate = new Date().toISOString();
      commit();
      showToast(`تم استيراد ${txs.length} حركة من Money Manager بنجاح!`);
    } catch (err) {
      showToast(err.message || 'تعذر قراءة الملف');
    }
  };
  $('#mmFileInput').addEventListener('change', (e) => {
    handleFile(e.target.files?.[0]);
    e.target.value = '';
  });
  const dz = $('#mmDropZone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    handleFile(e.dataTransfer?.files?.[0]);
  });

  $('#mmPasteOpenBtn').addEventListener('click', openPasteMmSheet);
  $('#mmDemoBtn').addEventListener('click', () => {
    const sample = createSampleState();
    state.mmTransactions = sample.mmTransactions;
    if (!state.settings.monthlyIncome) state.settings.monthlyIncome = sample.settings.monthlyIncome;
    if (!state.settings.fixedEssentials) state.settings.fixedEssentials = sample.settings.fixedEssentials;
    commit();
    showToast('تم تحميل بيانات Money Manager التجريبية');
  });

  $('#advIncome').addEventListener('input', (e) => {
    state.settings.monthlyIncome = Number(e.target.value) || 0;
    saveState(state);
    renderAdvisorKeepInputs();
  });
  $('#advEssentials').addEventListener('input', (e) => {
    state.settings.fixedEssentials = Number(e.target.value) || 0;
    saveState(state);
    renderAdvisorKeepInputs();
  });
  $$('[data-strategy]').forEach((b) => {
    b.addEventListener('click', () => {
      state.settings.strategy = b.dataset.strategy;
      commit();
    });
  });
  $('#txSearchInput').addEventListener('input', renderTransactionsList);
  $('#clearMmBtn').addEventListener('click', () => {
    if (!state.mmTransactions.length) return;
    if (confirm('هل تريد مسح جميع معاملات Money Manager المستوردة؟')) {
      state.mmTransactions = [];
      commit();
      showToast('تم مسح المعاملات المستوردة');
    }
  });

  // الإعدادات والنسخ الاحتياطي
  $('#currencySelect').addEventListener('change', (e) => {
    state.settings.currency = e.target.value;
    commit();
  });
  $('#themeSelect').addEventListener('change', (e) => {
    state.settings.theme = e.target.value;
    commit();
  });
  $('#exportCalendarAllBtn').addEventListener('click', () => {
    if (!exportCardsToCalendar(state.cards, state.settings.currency)) {
      showToast('لا توجد كروت لتصدير مواعيدها');
    } else {
      showToast('تم تحميل ملف كل المواعيد (.ics)');
    }
  });
  $('#exportBackupBtn').addEventListener('click', () => {
    downloadJsonBackup(state);
    showToast('تم تحميل النسخة الاحتياطية (.json)');
  });
  $('#importBackupBtn').addEventListener('click', () => $('#backupFileInput').click());
  $('#backupFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      state = { ...createEmptyState(), ...parsed };
      commit();
      showToast('تم استرجاع النسخة الاحتياطية بنجاح');
    } catch {
      showToast('ملف النسخة الاحتياطية غير صالح');
    }
    e.target.value = '';
  });
  $('#loadSampleDataBtn').addEventListener('click', () => {
    if (confirm('هل تريد استبدال البيانات الحالية ببيانات مصرية تجريبية؟')) {
      state = createSampleState();
      commit();
      showToast('تم تحميل البيانات التجريبية');
    }
  });
  $('#resetAllBtn').addEventListener('click', () => {
    if (confirm('تحذير: سيتم مسح كل الكروت والمعاملات من هذا الجهاز. متأكد؟')) {
      state = createEmptyState();
      commit();
      showToast('تم المسح بنجاح — ابدأ بإضافة كروتك');
    }
  });
}

/** تحديث نتائج الأولويات أثناء الكتابة بدون فقدان الـ focus من الحقل */
function renderAdvisorKeepInputs() {
  const cur = state.settings.currency;
  const a = analyzeSpendingAndPriorities(state);
  $('#advisorSummary').innerHTML = `
    <div class="result-grid" style="margin-top:0;">
      <div class="result-metric">
        <span class="result-metric-label">صافي الصرف الحر الآمن</span>
        <span class="result-metric-val ok num">${esc(formatMoney(a.safeToSpend, cur))}</span>
      </div>
      <div class="result-metric">
        <span class="result-metric-label">إجمالي الكشف القريب</span>
        <span class="result-metric-val danger num">${esc(formatMoney(a.totalStatementDue, cur))}</span>
      </div>
      <div class="result-metric">
        <span class="result-metric-label">الضروريات (Money Manager)</span>
        <span class="result-metric-val num">${a.needPct.toFixed(0)}%</span>
      </div>
      <div class="result-metric">
        <span class="result-metric-label">الكماليات والرفاهية</span>
        <span class="result-metric-val gold num">${a.wantPct.toFixed(0)}%</span>
      </div>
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
  renderHome();
}

/* ==========================================================================
   تسجيل الـ Service Worker وتشغيل التطبيق
   ========================================================================== */
function registerSW() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.log('Service Worker غير مفعل حالياً:', err.message);
    });
  }
}

bindEvents();
renderAll();
runInterestComparison();
runInstallmentCalc();
runUtilCalc();
registerSW();
