/* ==========================================================================
   js/icsExport.js — تصدير مواعيد السداد إلى تقويم الآيفون (.ics)
   ==========================================================================
   على iOS Safari، تطبيقات الـ PWA بتكون محدودة شوية في إشعارات الخلفية،
   عشان كده الحل العبقري والمضمون هو تصدير ملف .ics يضيف مواعيد السداد
   مباشرة في Apple Calendar بتذكير قبل الميعاد بـ 3 أيام وبيوم واحد!
   ========================================================================== */

import { getCardMetrics } from './calculator.js';
import { formatMoney } from './storage.js';

function pad(n) {
  return String(n).padStart(2, '0');
}

function toIcsDate(date) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

function escapeIcs(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

export function exportCardsToCalendar(cards, currency = 'EGP') {
  if (!cards.length) return false;

  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Kartak App//Credit Card Reminders//AR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:مواعيد سداد كارتك',
  ];

  cards.forEach((card) => {
    const m = getCardMetrics(card);
    const dueStr = toIcsDate(m.nextDue.date);
    const nextDay = new Date(m.nextDue.date.getTime() + 86400000);
    const endStr = toIcsDate(nextDay);
    const stmtAmount = m.statementBalance > 0 ? formatMoney(m.statementBalance, currency) : 'غير محدد';
    const minAmount = m.minDue > 0 ? formatMoney(m.minDue, currency) : '0';

    const title = `سداد كارت ${card.name} (${card.last4 || '****'})`;
    const desc = [
      `البنك: ${card.bank || card.name}`,
      `مبلغ الكشف المطلوب: ${stmtAmount}`,
      `الحد الأدنى للسداد: ${minAmount}`,
      `تجنب الفائدة الشهرية (${card.monthlyInterest || 0}%) وغرامة التأخير!`,
    ].join('\\n');

    lines.push(
      'BEGIN:VEVENT',
      `UID:kartak-due-${card.id}-${dueStr}@kartak.local`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${dueStr}`,
      `DTEND;VALUE=DATE:${endStr}`,
      `SUMMARY:${escapeIcs(title)}`,
      `DESCRIPTION:${desc}`,
      `RRULE:FREQ=MONTHLY;BYMONTHDAY=${Math.min(28, Number(card.dueDay) || 1)}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcs(`تذكير بعد 3 أيام: ${title}`)}`,
      'TRIGGER:-P3D',
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcs(`تذكير غداً: ${title}`)}`,
      'TRIGGER:-P1D',
      'END:VALARM',
      'END:VEVENT'
    );
  });

  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = cards.length === 1 ? `kartak-${cards[0].last4 || 'card'}-due.ics` : 'kartak-all-due-dates.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
