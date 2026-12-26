/* ==========================================================================
   js/calculator.js — الحسابات المالية وحاسبة الكريديت كارد الآمنة
   ==========================================================================
   هنا كل المعادلات الرياضية في مكان واحد عشان تقدر تتعلم منها بسهولة:
   1. مقيّم حسابي آمن (Safe Expression Evaluator) بدون eval()
   2. حساب مواعيد الكشف والاستحقاق وفترة السماح
   3. محاكاة سداد الكريديت كارد (حد أدنى vs مبلغ ثابت)
   4. حاسبة التقسيط والفائدة الفعلية السنوية (APR)
   5. حاسبة نسبة الاستهلاك والـ i-Score
   ========================================================================== */

/**
 * تقييم معادلة حسابية بسيطة (+ - * / %) بأمان تام بدون استخدام eval()
 * دي طريقة آمنة واحترافية (Shunting-yard algorithm).
 */
export function safeEvaluate(expr) {
  const cleaned = String(expr || '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\s+/g, '');

  if (!cleaned) return 0;
  // نسمح بالأرقام والنقطة والعمليات الأساسية فقط
  if (!/^[0-9+\-*/.%()]+$/.test(cleaned)) {
    throw new Error('معادلة غير صالحة');
  }

  // نحول النسبة المئوية مثل 100+14% إلى 100+(100*14/100) زي آلة الآيفون، أو 50% لوحدها إلى (50/100)
  const normalized = cleaned
    .replace(/(\d+(?:\.\d+)?)([+\-])(\d+(?:\.\d+)?)%/g, '$1$2($1*$3/100)')
    .replace(/(\d+(?:\.\d+)?)%/g, '($1/100)');

  // تفكيك المعادلة إلى Tokens (أرقام وعلامات)
  const tokens = [];
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if ('+-*/()'.includes(ch)) {
      // التعامل مع الإشارة السالبة في البداية أو بعد عملية/قوس
      const prev = tokens[tokens.length - 1];
      const isUnaryMinus = ch === '-' && (!prev || '+-*/('.includes(prev));
      if (isUnaryMinus) {
        let num = '-';
        i++;
        while (i < normalized.length && /[0-9.]/.test(normalized[i])) num += normalized[i++];
        if (num === '-') throw new Error('صيغة سالبة غير مكتملة');
        tokens.push(Number(num));
      } else {
        tokens.push(ch);
        i++;
      }
    } else if (/[0-9.]/.test(ch)) {
      let num = '';
      while (i < normalized.length && /[0-9.]/.test(normalized[i])) num += normalized[i++];
      if (isNaN(Number(num))) throw new Error('رقم غير صالح');
      tokens.push(Number(num));
    } else {
      throw new Error('رمز غير مدعوم');
    }
  }

  // تحويل من Infix إلى Reverse Polish Notation (RPN)
  const prec = { '+': 1, '-': 1, '*': 2, '/': 2 };
  const output = [];
  const ops = [];
  for (const t of tokens) {
    if (typeof t === 'number') {
      output.push(t);
    } else if (t === '(') {
      ops.push(t);
    } else if (t === ')') {
      while (ops.length && ops[ops.length - 1] !== '(') output.push(ops.pop());
      if (!ops.length) throw new Error('أقواس غير متزنة');
      ops.pop();
    } else {
      while (ops.length && ops[ops.length - 1] !== '(' && prec[ops[ops.length - 1]] >= prec[t]) {
        output.push(ops.pop());
      }
      ops.push(t);
    }
  }
  while (ops.length) {
    const top = ops.pop();
    if (top === '(') throw new Error('أقواس غير متزنة');
    output.push(top);
  }

  // حساب الناتج من RPN
  const stack = [];
  for (const t of output) {
    if (typeof t === 'number') {
      stack.push(t);
    } else {
      const b = stack.pop();
      const a = stack.pop();
      if (a === undefined || b === undefined) throw new Error('معادلة ناقصة');
      if (t === '+') stack.push(a + b);
      else if (t === '-') stack.push(a - b);
      else if (t === '*') stack.push(a * b);
      else if (t === '/') {
        if (b === 0) throw new Error('لا يمكن القسمة على صفر');
        stack.push(a / b);
      }
    }
  }
  const result = stack[0];
  if (!Number.isFinite(result)) throw new Error('ناتج غير معرف');
  return Math.round(result * 1e6) / 1e6;
}

/**
 * حساب أقرب تاريخ قادم ليوم محدد في الشهر (مثلاً يوم 25)
 * يرجع عدد الأيام المتبقية والتاريخ نفسه.
 */
export function getNextMonthDay(dayOfMonth, fromDate = new Date()) {
  const safeDay = Math.min(Math.max(1, Number(dayOfMonth) || 1), 31);
  const today = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());

  const makeDate = (year, month) => {
    const lastDay = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(safeDay, lastDay));
  };

  let target = makeDate(today.getFullYear(), today.getMonth());
  if (target < today) {
    target = makeDate(today.getFullYear(), today.getMonth() + 1);
  }
  const daysLeft = Math.round((target - today) / 86400000);
  return { date: target, daysLeft };
}

/** تنسيق تاريخ عربي مختصر مثل "12 مايو" */
export function formatArabicDate(date) {
  try {
    return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short' }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** حساب مؤشرات الكارت الأساسية (استهلاك، حد متاح، حد أدنى، فائدة شهرية متوقعة، مواعيد) */
export function getCardMetrics(card, now = new Date()) {
  const limit = Math.max(0, Number(card.limit) || 0);
  const balance = Math.max(0, Number(card.balance) || 0);
  const statementBalance = Math.max(0, Number(card.statementBalance) || 0);
  const monthlyRate = Math.max(0, Number(card.monthlyInterest) || 0) / 100;
  const minPct = Math.max(1, Number(card.minPaymentPct) || 5) / 100;

  const available = Math.max(0, limit - balance);
  const utilization = limit > 0 ? (balance / limit) * 100 : 0;
  const minDue = statementBalance > 0 ? Math.min(statementBalance, Math.max(50, statementBalance * minPct)) : 0;
  const monthlyInterestIfCarried = statementBalance * monthlyRate;
  const installmentMonthly = (card.installments || []).reduce((sum, i) => sum + (Number(i.monthly) || 0), 0);

  const nextDue = getNextMonthDay(card.dueDay, now);
  const nextStatement = getNextMonthDay(card.statementDay, now);

  // تقدير أيام السماح المتبقية لو اشتريت النهاردة
  const daysInCycle = 30;
  const graceBase = Number(card.graceDays) || 55;
  const estimatedGraceToday = Math.max(
    Math.round(graceBase - daysInCycle),
    Math.min(graceBase, Math.round(nextStatement.daysLeft + (graceBase - daysInCycle)))
  );

  // تصنيف صحة الاستهلاك (i-Score)
  let utilLevel = 'ok';
  if (utilization > 60) utilLevel = 'danger';
  else if (utilization > 30) utilLevel = 'warn';

  return {
    limit,
    balance,
    statementBalance,
    available,
    utilization,
    utilLevel,
    minDue,
    monthlyInterestIfCarried,
    aprApprox: monthlyRate * 12 * 100,
    installmentMonthly,
    nextDue,
    nextStatement,
    estimatedGraceToday,
  };
}

/**
 * محاكاة سداد الكريديت كارد شهر بشهر
 * تقارن بين:
 *  - دفع الحد الأدنى فقط (minimum-only trap)
 *  - دفع مبلغ ثابت من اختيارك
 */
export function simulatePayoff({ balance, monthlyRatePct, minPct = 5, fixedPayment = 0, floorMin = 100 }) {
  const startBal = Math.max(0, Number(balance) || 0);
  const r = Math.max(0, Number(monthlyRatePct) || 0) / 100;
  const mPct = Math.max(1, Number(minPct) || 5) / 100;
  const maxMonths = 120; // حد أقصى 10 سنوات

  const run = (mode) => {
    let bal = startBal;
    let totalInterest = 0;
    let months = 0;
    const curve = [startBal];

    while (bal > 0.5 && months < maxMonths) {
      months++;
      const interest = bal * r;
      totalInterest += interest;
      bal += interest;

      let pay;
      if (mode === 'min') {
        pay = Math.max(floorMin, bal * mPct);
      } else {
        pay = Math.max(Number(fixedPayment) || 0, Math.max(floorMin, bal * mPct));
        if (fixedPayment > 0) pay = fixedPayment;
      }

      // لو الدفعة أقل من الفائدة الشهرية الدين هيزيد للأبد
      if (mode === 'custom' && pay <= interest && bal > interest) {
        return { months: Infinity, totalInterest: Infinity, totalPaid: Infinity, curve, growsForever: true };
      }

      if (pay >= bal) {
        bal = 0;
      } else {
        bal -= pay;
      }
      curve.push(Math.round(bal));
    }

    return {
      months,
      totalInterest: Math.round(totalInterest),
      totalPaid: Math.round(startBal + totalInterest),
      curve,
      growsForever: bal > 0.5,
    };
  };

  const minimumPlan = run('min');
  const customPlan = fixedPayment > 0 ? run('custom') : null;
  const interestSaved =
    customPlan && Number.isFinite(customPlan.totalInterest) && Number.isFinite(minimumPlan.totalInterest)
      ? Math.max(0, minimumPlan.totalInterest - customPlan.totalInterest)
      : 0;

  return {
    minimumPlan,
    customPlan,
    interestSaved,
    monthsSaved:
      customPlan && Number.isFinite(customPlan.months) && Number.isFinite(minimumPlan.months)
        ? Math.max(0, minimumPlan.months - customPlan.months)
        : 0,
  };
}

/**
 * حاسبة التقسيط (تحسب القسط الشهري بنظام البنوك المصرية الشائع - Flat Rate - + نسبة الفائدة الفعلية APR)
 */
export function calculateInstallment({ cashPrice, months, monthlyFlatRatePct = 0, adminFeePct = 0 }) {
  const price = Math.max(0, Number(cashPrice) || 0);
  const n = Math.max(1, Math.min(60, Math.round(Number(months) || 1)));
  const flatR = Math.max(0, Number(monthlyFlatRatePct) || 0) / 100;
  const fee = price * (Math.max(0, Number(adminFeePct) || 0) / 100);

  const totalInterest = price * flatR * n;
  const totalPaid = price + totalInterest + fee;
  const monthlyPayment = (price + totalInterest) / n;

  // تقريب الفائدة الفعلية السنوية (Effective APR) بطريقة Bisection
  let effectiveAnnualPct = 0;
  if (totalPaid > price && price > 0) {
    let low = 0;
    let high = 0.25; // حتى 25% شهرياً
    for (let iter = 0; iter < 40; iter++) {
      const mid = (low + high) / 2;
      let pv = 0;
      for (let t = 1; t <= n; t++) {
        pv += monthlyPayment / Math.pow(1 + mid, t);
      }
      pv -= fee; // الرسوم الإدارية تُخصم من صافي القيمة عند البداية
      if (pv > price) low = mid;
      else high = mid;
    }
    const monthlyEff = (low + high) / 2;
    effectiveAnnualPct = (Math.pow(1 + monthlyEff, 12) - 1) * 100;
  }

  return {
    cashPrice: price,
    months: n,
    adminFee: Math.round(fee),
    totalInterest: Math.round(totalInterest),
    totalPaid: Math.round(totalPaid),
    monthlyPayment: Math.round(monthlyPayment),
    extraOverCash: Math.round(totalPaid - price),
    extraPct: price > 0 ? ((totalPaid - price) / price) * 100 : 0,
    effectiveAnnualPct: Math.round(effectiveAnnualPct * 10) / 10,
  };
}

/**
 * حاسبة نسبة الاستهلاك والـ i-Score
 * بتقولك بالظبط تدفع كام قبل قفل الكشف عشان تنزل تحت 30% أو 10%.
 */
export function calculateUtilizationAdvice(limit, balance) {
  const L = Math.max(1, Number(limit) || 1);
  const B = Math.max(0, Number(balance) || 0);
  const pct = (B / L) * 100;

  const target30 = L * 0.3;
  const target10 = L * 0.1;

  let status = 'ممتاز';
  let level = 'ok';
  let tip = 'استهلاكك مثالي وممتاز جداً لتقييمك الائتماني في الـ i-Score.';

  if (pct > 60) {
    status = 'مرتفع جداً';
    level = 'danger';
    tip = 'الاستهلاك فوق 60% بيضغط على الـ i-Score بتاعك. يفضل تسدد جزء قبل تاريخ قفل الكشف.';
  } else if (pct > 30) {
    status = 'متوسط / مرتفع';
    level = 'warn';
    tip = 'يفضل تنزل بالاستهلاك تحت 30% قبل إصدار الكشف للحفاظ على تقييم ائتماني قوي.';
  } else if (pct > 10) {
    status = 'جيد جداً';
    level = 'ok';
    tip = 'وضعك في الأمان! ولو حبيت توصل لأفضل درجة ممكنة خليها تحت 10%.';
  }

  return {
    limit: L,
    balance: B,
    utilizationPct: Math.round(pct * 10) / 10,
    payToReach30: Math.max(0, Math.round(B - target30)),
    payToReach10: Math.max(0, Math.round(B - target10)),
    status,
    level,
    tip,
  };
}
