/* ==========================================================================
   js/moneyManager.js — مستورد ملفات Money Manager (CSV / TSV / Excel)
   ==========================================================================
   يدعم الصيغة الرسمية لبرنامج Realbyte Money Manager:
   Date | Account | Category | Subcategory | Note | Amount | Income/Expense | Tag | Description
   ويدعم كمان أي ملف CSV/TSV عربي أو إنجليزي بأسماء أعمدة قريبة!
   ========================================================================== */

import { makeId } from './storage.js';

/** قاموس ذكي لربط أسماء الأعمدة المختلفة (إنجليزي وعربي) */
const COLUMN_ALIASES = {
  date: ['date', 'time', 'period', 'تاريخ', 'التاريخ', 'الوقت'],
  account: ['account', 'wallet', 'card', 'حساب', 'الحساب', 'المحفظة', 'الكارت'],
  category: ['category', 'group', 'فئة', 'الفئة', 'التصنيف', 'تصنيف'],
  subcategory: ['subcategory', 'sub category', 'فرعية', 'الفئة الفرعية'],
  note: ['note', 'memo', 'title', 'ملاحظة', 'الملاحظة', 'بيان'],
  description: ['description', 'desc', 'detail', 'details', 'وصف', 'الوصف', 'تفاصيل'],
  amount: ['amount', 'value', 'sum', 'egp', 'eur', 'usd', 'مبلغ', 'المبلغ', 'القيمة'],
  type: ['income/expense', 'type', 'kind', 'flow', 'النوع', 'نوع', 'دخل/مصروف'],
};

function normalizeHeader(str) {
  return String(str || '').replace(/^\uFEFF/, '').trim().toLowerCase();
}

/** اكتشاف الفاصل تلقائياً: Tab أم فاصلة أم فاصلة منقوطة */
function detectDelimiter(text) {
  const firstLines = text.split(/\r?\n/).slice(0, 5).join('\n');
  const tabs = (firstLines.match(/\t/g) || []).length;
  const semis = (firstLines.match(/;/g) || []).length;
  const commas = (firstLines.match(/,/g) || []).length;
  if (tabs >= commas && tabs >= semis && tabs > 0) return '\t';
  if (semis > commas) return ';';
  return ',';
}

/** تحليل سطر CSV/TSV مع احترام علامات التنصيص "..." */
function parseDelimitedLine(line, delimiter) {
  const cells = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

/** مطابقة الأعمدة بالأسماء المحتملة */
function mapColumns(headers) {
  const normHeaders = headers.map(normalizeHeader);
  const index = {};
  for (const [key, aliases] of Object.entries(COLUMN_ALIASES)) {
    const found = normHeaders.findIndex((h) => aliases.some((a) => h === a || h.includes(a)));
    if (found !== -1) index[key] = found;
  }
  return index;
}

/** تحويل أي صيغة تاريخ إلى YYYY-MM-DD */
function normalizeDate(raw) {
  if (!raw) return new Date().toISOString().slice(0, 10);
  // Excel serial date
  if (typeof raw === 'number' && raw > 25000 && raw < 70000) {
    const dt = new Date(Math.round((raw - 25569) * 86400 * 1000));
    return dt.toISOString().slice(0, 10);
  }
  const s = String(raw).trim().split(/\s+/)[0];
  if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(s)) {
    const [y, m, d] = s.split(/[-/.]/);
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(s)) {
    const [p1, p2, p3] = s.split(/[-/.]/);
    const year = p3.length === 2 ? `20${p3}` : p3;
    const n1 = Number(p1);
    const n2 = Number(p2);
    // لو الأول > 12 فهو يوم (DD/MM/YYYY) وإلا نفترض صيغة Realbyte (MM/DD/YYYY) إلا لو الثاني > 12
    let day = n1;
    let month = n2;
    if (n2 > 12 && n1 <= 12) {
      month = n1;
      day = n2;
    } else if (n1 <= 12 && n2 <= 12) {
      // في Money Manager الرسمي الصيغة الافتراضية MM/DD/YYYY
      month = n1;
      day = n2;
    }
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

/** تحويل نص المبلغ لرقم صافي */
function parseAmount(raw) {
  if (typeof raw === 'number') return Math.abs(raw);
  const cleaned = String(raw || '')
    .replace(/[^\d.,-]/g, '')
    .replace(/,(?=\d{3}(\D|$))/g, '');
  const num = parseFloat(cleaned.replace(',', '.'));
  return Number.isFinite(num) ? Math.abs(num) : 0;
}

/** تحديد نوع الحركة: income | expense | transfer */
function normalizeType(rawType, rawAmount) {
  const t = String(rawType || '').trim().toLowerCase();
  if (/transfer|تحويل|سداد كارت/.test(t)) return 'transfer';
  if (/income|salary|دخل|ايراد|إيراد|راتب|مرتب/.test(t)) return 'income';
  if (/expense|spend|مصروف|صرف/.test(t)) return 'expense';
  // لو مفيش عمود نوع نحدد من إشارة المبلغ
  if (String(rawAmount || '').trim().startsWith('-')) return 'expense';
  return 'expense';
}

/** تحويل مصفوفة صفوف (من CSV أو Excel) إلى معاملات نظيفة */
export function rowsToTransactions(rows) {
  if (!Array.isArray(rows) || rows.length < 2) {
    throw new Error('الملف فارغ أو لا يحتوي على صفوف بيانات كافية.');
  }

  // نبحث عن أول صف فيه عناوين أعمدة واضحة
  let headerRowIdx = 0;
  let colMap = {};
  for (let i = 0; i < Math.min(rows.length, 5); i++) {
    const candidate = mapColumns(rows[i]);
    if (candidate.amount !== undefined || candidate.category !== undefined) {
      headerRowIdx = i;
      colMap = candidate;
      break;
    }
  }

  // لو الأعمدة ملهاش عناوين واضحة نفترض الترتيب الرسمي لـ Money Manager
  if (colMap.amount === undefined && rows[0].length >= 6) {
    colMap = { date: 0, account: 1, category: 2, subcategory: 3, note: 4, amount: 5, type: 6, description: 8 };
    headerRowIdx = -1;
  }

  const transactions = [];
  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => !String(c ?? '').trim())) continue;

    const rawAmount = colMap.amount !== undefined ? row[colMap.amount] : 0;
    const amount = parseAmount(rawAmount);
    if (amount <= 0) continue;

    const category = String(colMap.category !== undefined ? row[colMap.category] : 'أخرى').trim() || 'أخرى';
    const sub = String(colMap.subcategory !== undefined ? row[colMap.subcategory] : '').trim();
    const note = String(colMap.note !== undefined ? row[colMap.note] : '').trim();
    const desc = String(colMap.description !== undefined ? row[colMap.description] : '').trim();
    const account = String(colMap.account !== undefined ? row[colMap.account] : 'عام').trim() || 'عام';
    const rawType = colMap.type !== undefined ? row[colMap.type] : '';
    const date = normalizeDate(colMap.date !== undefined ? row[colMap.date] : '');

    transactions.push({
      id: makeId('mm'),
      date,
      account,
      category: sub && !note ? `${category} - ${sub}` : category,
      note: note || desc || sub || category,
      amount: Math.round(amount * 100) / 100,
      type: normalizeType(rawType, rawAmount),
    });
  }

  if (!transactions.length) {
    throw new Error('لم يتم العثور على معاملات مالية صالحة في الملف.');
  }
  return transactions;
}

/** قراءة نص CSV أو TSV وتحويله إلى معاملات */
export function parseMoneyManagerText(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!clean) throw new Error('النص فارغ.');
  const delimiter = detectDelimiter(clean);
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const rows = lines.map((line) => parseDelimitedLine(line, delimiter));
  return rowsToTransactions(rows);
}

/** تحميل مكتبة SheetJS ديناميكياً عند الحاجة فقط لقراءة ملفات .xlsx/.xls */
function loadSheetJsIfNeeded() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
    script.onload = () => resolve(window.XLSX);
    script.onerror = () =>
      reject(new Error('لتقرأ ملف Excel (.xlsx) لازم تكون متصل بالإنترنت، أو صدّر الملف بصيغة TSV / CSV من Google Sheets واستورده أوفلاين.'));
    document.head.appendChild(script);
  });
}

/** قراءة ملف مرفوع من المستخدم (CSV / TSV / TXT / XLSX / XLS) */
export async function importMoneyManagerFile(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    const XLSX = await loadSheetJsIfNeeded();
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, raw: true });
    return rowsToTransactions(rows);
  }
  const text = await file.text();
  return parseMoneyManagerText(text);
}
