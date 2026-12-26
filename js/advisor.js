/* ==========================================================================
   js/advisor.js — محرك تحليل أولويات الصرف والسداد
   ==========================================================================
   يجمع بين:
   1. بيانات كروت الائتمان (المواعيد، الفوائد، الاستهلاك، الأقساط)
   2. بيانات Money Manager المستوردة (الدخل، الفئات، الصرف الكلي)
   3. استراتيجية السداد (الأفالنْش: أعلى فائدة أولاً | السنوبول: أقل دين أولاً)
   ويطلعلك خطة واضحة مرتبة بالأولويات وبنصائح عملية!
   ========================================================================== */

import { getCardMetrics } from './calculator.js';
import { formatMoney } from './storage.js';

/** تصنيف كل فئة إلى ضروريات (need) أو كماليات (want) باللغة العربية أو الإنجليزية */
const WANT_KEYWORDS = [
  'food', 'restaurant', 'dining', 'delivery', 'talabat', 'coffee', 'cafe', 'shopping',
  'clothes', 'fashion', 'entertainment', 'games', 'subscriptions', 'gym', 'travel',
  'gift', 'beauty', 'luxury', 'مطاعم', 'أكل', 'اكل', 'طلبات', 'كافيه', 'قهوة',
  'تسوق', 'شوبنج', 'ملابس', 'ترفيه', 'خروج', 'خروجات', 'اشتراكات', 'جيم', 'هدايا', 'سفر',
];

const NEED_KEYWORDS = [
  'rent', 'housing', 'bills', 'utility', 'electricity', 'water', 'gas', 'internet',
  'groceries', 'supermarket', 'transport', 'fuel', 'health', 'medical', 'pharmacy',
  'education', 'school', 'إيجار', 'ايجار', 'فواتير', 'كهرباء', 'مياه', 'غاز', 'انترنت',
  'سوبر', 'بقالة', 'طلبات البيت', 'مواصلات', 'بنزين', 'صحة', 'صيدلية', 'دواء', 'تعليم', 'أقساط',
];

export function classifyCategory(catName) {
  const s = String(catName || '').toLowerCase();
  if (WANT_KEYWORDS.some((k) => s.includes(k))) return 'want';
  if (NEED_KEYWORDS.some((k) => s.includes(k))) return 'need';
  return 'other';
}

export function analyzeSpendingAndPriorities(state) {
  const currency = state.settings.currency || 'EGP';
  const strategy = state.settings.strategy || 'avalanche';
  const txs = state.mmTransactions || [];
  const cards = state.cards || [];

  // 1. تلخيص معاملات Money Manager
  let importedIncome = 0;
  let totalExpenses = 0;
  let totalTransfers = 0;
  let wantTotal = 0;
  let needTotal = 0;
  const catMap = {};

  for (const tx of txs) {
    const amt = Number(tx.amount) || 0;
    if (tx.type === 'income') {
      importedIncome += amt;
    } else if (tx.type === 'transfer') {
      totalTransfers += amt;
    } else {
      totalExpenses += amt;
      const cat = tx.category || 'أخرى';
      const kind = classifyCategory(cat);
      if (kind === 'want') wantTotal += amt;
      if (kind === 'need') needTotal += amt;
      if (!catMap[cat]) catMap[cat] = { name: cat, amount: 0, count: 0, kind };
      catMap[cat].amount += amt;
      catMap[cat].count += 1;
    }
  }

  const categories = Object.values(catMap)
    .sort((a, b) => b.amount - a.amount)
    .map((c) => ({
      ...c,
      pctOfExpense: totalExpenses > 0 ? (c.amount / totalExpenses) * 100 : 0,
    }));

  // الدخل والالتزامات المعتمدة (نأخذ الأكبر من الإدخال اليدوي أو المستورد لو غير محدد)
  const monthlyIncome = Number(state.settings.monthlyIncome) > 0
    ? Number(state.settings.monthlyIncome)
    : importedIncome;

  const fixedEssentials = Number(state.settings.fixedEssentials) > 0
    ? Number(state.settings.fixedEssentials)
    : needTotal;

  // 2. تحليل الكروت والمواعيد
  const cardMetrics = cards.map((card) => ({ card, m: getCardMetrics(card) }));
  const totalStatementDue = cardMetrics.reduce((s, x) => s + x.m.statementBalance, 0);
  const totalMinDue = cardMetrics.reduce((s, x) => s + x.m.minDue, 0);
  const totalDebt = cardMetrics.reduce((s, x) => s + x.m.balance, 0);
  const totalInstallments = cardMetrics.reduce((s, x) => s + x.m.installmentMonthly, 0);

  // الفائض المتاح للسداد/الادخار بعد الالتزامات الأساسية
  const surplusAfterEssentials = Math.max(0, monthlyIncome - fixedEssentials);
  // الرقم الآمن للصرف الحر بعد تغطية الكشف المستحق بالكامل
  const safeToSpend = Math.max(0, monthlyIncome - fixedEssentials - totalStatementDue);

  // 3. بناء قائمة الأولويات المرتبة
  const priorities = [];

  // أولوية 1: كروت قريبة جداً من الاستحقاق (خلال 7 أيام) — لتجنب غرامات التأخير والـ i-Score
  const urgentCards = cardMetrics
    .filter((x) => x.m.statementBalance > 0 && x.m.nextDue.daysLeft <= 7)
    .sort((a, b) => a.m.nextDue.daysLeft - b.m.nextDue.daysLeft);

  urgentCards.forEach(({ card, m }) => {
    priorities.push({
      rankType: 'urgent',
      title: `سداد عاجل: ${card.name} (${card.last4 || '****'})`,
      desc:
        m.nextDue.daysLeft === 0
          ? `النهاردة آخر ميعاد سداد! ادفع الكشف لتجنب فائدة ${formatMoney(m.monthlyInterestIfCarried, currency)} وغرامة تأخير.`
          : `متبقي ${m.nextDue.daysLeft} أيام فقط على السداد. ادفع الكشف بالكامل (${formatMoney(m.statementBalance, currency)}) أو على الأقل الحد الأدنى (${formatMoney(m.minDue, currency)}) لحماية الـ i-Score.`,
      amount: m.statementBalance,
    });
  });

  // أولوية 2: ترتيب سداد الديون حسب الاستراتيجية (الأفالنْش vs السنوبول)
  const indebted = cardMetrics.filter((x) => x.m.balance > 0);
  const sortedDebt = [...indebted].sort((a, b) => {
    if (strategy === 'snowball') return a.m.balance - b.m.balance;
    return (Number(b.card.monthlyInterest) || 0) - (Number(a.card.monthlyInterest) || 0);
  });

  if (sortedDebt.length > 0 && surplusAfterEssentials > 0) {
    let remainingBudget = surplusAfterEssentials;
    // نحجز الحد الأدنى لكل الكروت أولاً
    sortedDebt.forEach(({ m }) => {
      remainingBudget = Math.max(0, remainingBudget - m.minDue);
    });
    const topTarget = sortedDebt[0];
    const suggestedPay = Math.min(topTarget.m.balance, topTarget.m.minDue + remainingBudget);
    priorities.push({
      rankType: 'gold',
      title:
        strategy === 'avalanche'
          ? `وجّه أكبر دفعة لـ ${topTarget.card.name} (الأعلى فائدة ${topTarget.card.monthlyInterest}%)`
          : `وجّه أكبر دفعة لـ ${topTarget.card.name} (أقل مديونية — تخلص منه أسرع)`,
      desc:
        strategy === 'avalanche'
          ? `طريقة الأفالنْش بتوفر عليك أكبر قدر من الفوائد الشهرية. المتاح لتوجيهه لهذا الكارت: ${formatMoney(suggestedPay, currency)}.`
          : `طريقة السنوبول بتقفل الكارت الأصغر بسرعة وبتزود التزامك النفسي. المتاح لتوجيهه: ${formatMoney(suggestedPay, currency)}.`,
      amount: suggestedPay,
    });
  }

  // أولوية 3: تحذير لو نسبة استهلاك أي كارت فوق 30%
  cardMetrics
    .filter((x) => x.m.utilization > 30)
    .sort((a, b) => b.m.utilization - a.m.utilization)
    .forEach(({ card, m }) => {
      const targetPay = Math.max(0, Math.round(m.balance - m.limit * 0.3));
      priorities.push({
        rankType: 'normal',
        title: `خفّض استهلاك ${card.name} تحت 30% (حالياً ${m.utilization.toFixed(0)}%)`,
        desc: `ادفع ${formatMoney(targetPay, currency)} قبل تاريخ قفل الكشف (خلال ${m.nextStatement.daysLeft} يوم) عشان تحافظ على تقييمك في الـ i-Score.`,
        amount: targetPay,
      });
    });

  // أولوية 4: تحليل فئات الكماليات من Money Manager
  const topWants = categories.filter((c) => c.kind === 'want').slice(0, 2);
  topWants.forEach((cat) => {
    const shareOfIncome = monthlyIncome > 0 ? (cat.amount / monthlyIncome) * 100 : 0;
    if (shareOfIncome >= 7 || cat.amount >= 1500) {
      const cut30 = Math.round(cat.amount * 0.3);
      priorities.push({
        rankType: 'normal',
        title: `راجع مصاريف "${cat.name}" (${shareOfIncome > 0 ? `${shareOfIncome.toFixed(0)}% من دخلك` : `${cat.pctOfExpense.toFixed(0)}% من الصرف`})`,
        desc: `لو خفّضت البند ده 30% بس هتوفر ${formatMoney(cut30, currency)} شهرياً وتوجهها لسداد الكريديت أو الطوارئ.`,
        amount: cut30,
      });
    }
  });

  if (priorities.length === 0) {
    priorities.push({
      rankType: 'normal',
      title: 'وضعك المالي مستقر!',
      desc: 'مفيش كروت متأخرة ولا استهلاك مرتفع. استمر في سداد الكشف بالكامل شهرياً ووجّه الفائض للادخار أو صندوق الطوارئ.',
      amount: safeToSpend,
    });
  }

  return {
    monthlyIncome,
    importedIncome,
    fixedEssentials,
    totalExpenses,
    totalTransfers,
    wantTotal,
    needTotal,
    wantPct: totalExpenses > 0 ? (wantTotal / totalExpenses) * 100 : 0,
    needPct: totalExpenses > 0 ? (needTotal / totalExpenses) * 100 : 0,
    totalStatementDue,
    totalMinDue,
    totalDebt,
    totalInstallments,
    surplusAfterEssentials,
    safeToSpend,
    categories,
    priorities,
  };
}
