'use strict';

const { D } = require('./decimal');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function groupDigits(fixed) {
  const neg = fixed.startsWith('-');
  const [int, frac] = (neg ? fixed.slice(1) : fixed).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}${frac !== undefined ? `.${frac}` : ''}`;
}

/** ₱1,234.50 (decimal-safe). */
function peso(v, symbol = '₱') {
  const s = groupDigits(D(v).toFixed(2));
  return s.startsWith('-') ? `-${symbol}${s.slice(1)}` : `${symbol}${s}`;
}

function number(v, dp = 2) {
  return groupDigits(D(v).toFixed(dp));
}

/** Quantity without useless trailing zeros: 1,250.5 */
function qty(v, maxDp = 3) {
  const fixed = D(v).toDecimalPlaces(maxDp).toFixed(maxDp).replace(/\.?0+$/, '');
  return groupDigits(fixed === '-0' ? '0' : fixed);
}

function kg(v) {
  return `${qty(v)} kg`;
}

/** Weight with metric-ton hint for large values: 12,500 kg (12.5 MT) */
function weight(v) {
  const d = D(v);
  return d.abs().gte(1000) ? `${qty(d)} kg (${qty(d.div(1000), 3)} MT)` : `${qty(d)} kg`;
}

/** Business date 'YYYY-MM-DD' -> '26 Oct 2026'. */
function date(s) {
  if (!s) return '—';
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '—';
  return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`;
}

/** UTC DATETIME 'YYYY-MM-DD HH:MM:SS' -> '26 Oct 2026, 1:05 PM' in the display timezone. */
function datetime(s, tz = 'Asia/Manila') {
  if (!s) return '—';
  const dt = new Date(`${String(s).replace(' ', 'T').slice(0, 19)}Z`);
  if (Number.isNaN(dt.getTime())) return '—';
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: 'short', day: '2-digit', hour: 'numeric', minute: '2-digit', hour12: true,
    }).formatToParts(dt).map((x) => [x.type, x.value])
  );
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} ${p.dayPeriod}`;
}

/** UTC DATETIME -> business date YYYY-MM-DD in timezone. */
function localDate(s, tz = 'Asia/Manila') {
  if (!s) return '';
  const dt = new Date(`${String(s).replace(' ', 'T').slice(0, 19)}Z`);
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(dt);
}

function pct(v, dp = 2) {
  if (v === null || v === undefined || v === '') return '—';
  return `${number(v, dp)}%`;
}

/** SNAKE_CASE status -> 'Snake case'. */
function label(s) {
  if (!s) return '';
  const t = String(s).replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const STATUS_TONES = {
  green: ['ACTIVE', 'APPROVED', 'RECEIVED', 'COMPLETED', 'CONFIRMED', 'PAID', 'POSTED', 'PASSED', 'DELIVERED', 'SUCCEEDED', 'AUTO_APPROVED'],
  amber: ['PENDING_APPROVAL', 'PARTIALLY_RECEIVED', 'PARTIALLY_PAID', 'PARTIALLY_DELIVERED', 'IN_PROGRESS', 'QUALITY_INSPECTION',
    'CONDITIONAL', 'PACKED', 'DISPATCHED', 'COUNTING', 'WARNING', 'SUBMITTED', 'OPEN'],
  red: ['REJECTED', 'CANCELLED', 'VOID', 'VOIDED', 'FAILED', 'BLOCKED', 'INACTIVE', 'CRITICAL', 'OVERDUE'],
  blue: ['DRAFT', 'SCHEDULED', 'QUOTATION', 'INFO', 'RUNNING'],
  gray: ['CLOSED', 'ARCHIVED'],
};
function statusTone(s) {
  for (const [tone, list] of Object.entries(STATUS_TONES)) if (list.includes(s)) return tone;
  return 'gray';
}

/** HTML-escapes text for the rare places where markup is assembled in a template helper. */
function esc(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Plain decimal string for form inputs, without trailing fractional zeros: '1250.500' -> '1250.5', '1000' -> '1000'. */
function plain(v) {
  if (v === null || v === undefined || v === '') return '';
  const str = String(v).trim();
  return str.includes('.') ? str.replace(/0+$/, '').replace(/\.$/, '') : str;
}

module.exports = { plain, esc, peso, number, qty, kg, weight, date, datetime, localDate, pct, label, statusTone, groupDigits };
