/* ==========================================================================
   js/storage.js — هيكل البيانات وتنسيق الأرقام والعملات
   ==========================================================================
   يبدأ التطبيق فارغاً تماماً (صفر كروت، صفر مصاريف، صفر بيانات تجريبية).
   الحفظ الفعلي يتم مشفّراً عبر js/auth.js باستخدام AES-256-GCM.
   ========================================================================== */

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

/** الحالة الفارغة النظيفة التي يبدأ بها حسابك الجديد */
export function createEmptyState() {
  return {
    settings: {
      currency: 'EGP',
      theme: 'dark', // يليق باللوجو الأسود والعنابي والفضي
      monthlyIncome: 0,
      fixedEssentials: 0,
      strategy: 'avalanche', // avalanche | snowball
    },
    cards: [],
    cardLogs: [],
    mmTransactions: [],
    lastImportDate: null,
  };
}

/** دمج أي حالة مسترجعة مع الهيكل القياسي لضمان عدم نقص أي حقل */
export function normalizeState(raw) {
  const base = createEmptyState();
  if (!raw || typeof raw !== 'object') return base;
  return {
    ...base,
    ...raw,
    settings: { ...base.settings, ...(raw.settings || {}) },
    cards: Array.isArray(raw.cards) ? raw.cards : [],
    cardLogs: Array.isArray(raw.cardLogs) ? raw.cardLogs : [],
    mmTransactions: Array.isArray(raw.mmTransactions) ? raw.mmTransactions : [],
  };
}
