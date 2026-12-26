/* ==========================================================================
   js/storage.js — إدارة البيانات والتخزين المحلي (localStorage)
   ==========================================================================
   كل بياناتك محفوظة على جهازك فقط جوه المتصفح (localStorage).
   مفيش أي سيرفر خارجي بيقرأ أرقامك أو كروتك — خصوصية 100%.
   ========================================================================== */

const STORAGE_KEY = 'kartak_app_state_v1';

export const CURRENCIES = {
  EGP: { code: 'EGP', symbol: 'ج.م', name: 'جنيه مصري' },
  USD: { code: 'USD', symbol: '$', name: 'دولار أمريكي' },
  SAR: { code: 'SAR', symbol: 'ر.س', name: 'ريال سعودي' },
  AED: { code: 'AED', symbol: 'د.إ', name: 'درهم إماراتي' },
  EUR: { code: 'EUR', symbol: '€', name: 'يورو' },
};

/** توليد معرف فريد لكل كارت أو حركة */
export function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** تنسيق الأرقام بعلامة الآلاف وبشكل واضح */
export function formatMoney(amount, currencyCode = 'EGP', showDecimals = false) {
  const value = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(Math.round(value * 100) / 100);
  const symbol = CURRENCIES[currencyCode]?.symbol || currencyCode;
  return `${formatted} ${symbol}`;
}

export function formatNumber(amount, decimals = 0) {
  const value = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

/** الحالة الافتراضية للتطبيق */
export function createEmptyState() {
  return {
    settings: {
      currency: 'EGP',
      theme: 'auto', // auto | light | dark
      monthlyIncome: 0,
      fixedEssentials: 0,
      strategy: 'avalanche', // avalanche | snowball
    },
    cards: [],
    cardLogs: [], // سجل الدفعات والمشتريات المسجلة جوه كارتك
    mmTransactions: [], // المعاملات المستوردة من Money Manager
    lastImportDate: null,
  };
}

/** بيانات تجريبية مصرية واقعية عشان تجرب التطبيق أول مرة وتفهم كل ميزة */
export function createSampleState() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const day = (d) => `${y}-${m}-${String(Math.min(d, 28)).padStart(2, '0')}`;

  // نضبط ميعاد استحقاق كارت قريب عشان يبانلك تنبيه حقيقي
  const soonDue = ((now.getDate() + 4 - 1) % 28) + 1;
  const laterDue = ((now.getDate() + 18 - 1) % 28) + 1;
  const stmt1 = ((soonDue + 2 - 1) % 28) + 1;
  const stmt2 = ((laterDue + 3 - 1) % 28) + 1;

  return {
    settings: {
      currency: 'EGP',
      theme: 'auto',
      monthlyIncome: 28000,
      fixedEssentials: 8500,
      strategy: 'avalanche',
    },
    cards: [
      {
        id: 'card_cib_demo',
        name: 'CIB Titanium',
        bank: 'CIB',
        last4: '4821',
        theme: 'emerald',
        limit: 40000,
        balance: 18400, // إجمالي الرصيد المستخدم (شامل الأقساط + الكشف)
        statementBalance: 11200, // مبلغ الكشف المطلوب قبل ميعاد السداد
        statementDay: stmt1,
        dueDay: soonDue,
        graceDays: 55,
        monthlyInterest: 3.4, // % شهرياً
        minPaymentPct: 5,
        lateFee: 150,
        installments: [
          { id: 'inst_1', title: 'موبايل — تقسيط 12 شهر بدون فوائد', monthly: 1800, remainingMonths: 4 },
        ],
      },
      {
        id: 'card_bm_demo',
        name: 'Banque Misr Gold',
        bank: 'بنك مصر',
        last4: '9034',
        theme: 'charcoal',
        limit: 30000,
        balance: 6800,
        statementBalance: 4500,
        statementDay: stmt2,
        dueDay: laterDue,
        graceDays: 56,
        monthlyInterest: 2.9,
        minPaymentPct: 5,
        lateFee: 120,
        installments: [],
      },
    ],
    cardLogs: [
      {
        id: 'log_1',
        cardId: 'card_cib_demo',
        type: 'purchase',
        amount: 2150,
        note: 'سوبر ماركت — كارفور',
        date: day(Math.max(1, now.getDate() - 2)),
      },
      {
        id: 'log_2',
        cardId: 'card_bm_demo',
        type: 'payment',
        amount: 3000,
        note: 'سداد جزء من الكشف عبر InstaPay',
        date: day(Math.max(1, now.getDate() - 5)),
      },
    ],
    mmTransactions: [
      { id: 'mm_1', date: day(1), account: 'البنك', category: 'Salary', note: 'الراتب الشهري', amount: 28000, type: 'income' },
      { id: 'mm_2', date: day(2), account: 'البنك', category: 'Rent', note: 'إيجار الشقة', amount: 6500, type: 'expense' },
      { id: 'mm_3', date: day(3), account: 'البنك', category: 'Bills', note: 'كهرباء وإنترنت وغاز', amount: 1450, type: 'expense' },
      { id: 'mm_4', date: day(4), account: 'CIB Credit', category: 'Groceries', note: 'طلبات البيت الشهرية', amount: 3400, type: 'expense' },
      { id: 'mm_5', date: day(5), account: 'CIB Credit', category: 'Food', note: 'مطاعم وتوصيل طلبات', amount: 2650, type: 'expense' },
      { id: 'mm_6', date: day(7), account: 'Cash', category: 'Transport', note: 'بنزين وأوبر', amount: 1900, type: 'expense' },
      { id: 'mm_7', date: day(9), account: 'CIB Credit', category: 'Shopping', note: 'ملابس ومشتريات أونلاين', amount: 3800, type: 'expense' },
      { id: 'mm_8', date: day(11), account: 'Banque Misr Credit', category: 'Subscriptions', note: 'اشتراكات تطبيقات وجيم', amount: 1150, type: 'expense' },
      { id: 'mm_9', date: day(13), account: 'Cash', category: 'Coffee', note: 'كافيهات وخروجات', amount: 1400, type: 'expense' },
      { id: 'mm_10', date: day(14), account: 'البنك', category: 'Transfer', note: 'سداد كارت بنك مصر', amount: 3000, type: 'transfer' },
      { id: 'mm_11', date: day(15), account: 'Cash', category: 'Health', note: 'صيدلية وكشف', amount: 850, type: 'expense' },
    ],
    lastImportDate: new Date().toISOString(),
  };
}

/** قراءة الحالة من localStorage (لو أول مرة يفتح، نحمّل البيانات التجريبية) */
export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const sample = createSampleState();
      saveState(sample);
      return sample;
    }
    const parsed = JSON.parse(raw);
    const base = createEmptyState();
    return {
      ...base,
      ...parsed,
      settings: { ...base.settings, ...(parsed.settings || {}) },
      cards: Array.isArray(parsed.cards) ? parsed.cards : [],
      cardLogs: Array.isArray(parsed.cardLogs) ? parsed.cardLogs : [],
      mmTransactions: Array.isArray(parsed.mmTransactions) ? parsed.mmTransactions : [],
    };
  } catch (err) {
    console.warn('تعذر قراءة البيانات المحفوظة، سيتم استخدام حالة جديدة:', err);
    return createEmptyState();
  }
}

/** حفظ الحالة في localStorage */
export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.error('تعذر حفظ البيانات:', err);
  }
}

/** تصدير نسخة احتياطية بصيغة JSON */
export function downloadJsonBackup(state) {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `kartak-backup-${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
