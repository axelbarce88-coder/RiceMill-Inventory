'use strict';

/**
 * Date handling. DATETIME columns are stored in UTC; DATE columns hold business calendar dates in the
 * display timezone (default Asia/Manila). Range filters use business dates.
 */
const DEFAULT_TZ = 'Asia/Manila';

function partsInTz(date, tz = DEFAULT_TZ) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = ({ y, m, d }) => `${y}-${pad(m)}-${pad(d)}`;

/** Today's business date (YYYY-MM-DD) in the given timezone. */
function today(tz = DEFAULT_TZ) {
  return ymd(partsInTz(new Date(), tz));
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function diffDays(a, b) {
  const toUtc = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(b) - toUtc(a)) / 86400000);
}

function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Converts a business-date range [from, to] (inclusive, local timezone) into UTC DATETIME bounds
 * [startUtc, endUtcExclusive) for filtering DATETIME columns.
 */
function utcBounds(from, to, tz = DEFAULT_TZ) {
  const offsetMinutes = (dateStr) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const probe = new Date(Date.UTC(y, m - 1, d, 12));
    const local = new Date(probe.toLocaleString('en-US', { timeZone: tz }));
    const utc = new Date(probe.toLocaleString('en-US', { timeZone: 'UTC' }));
    return Math.round((local - utc) / 60000);
  };
  const toUtc = (dateStr) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const ms = Date.UTC(y, m - 1, d) - offsetMinutes(dateStr) * 60000;
    return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
  };
  return { start: toUtc(from), end: toUtc(addDays(to, 1)) };
}

const PRESETS = ['today', 'week', 'month', 'year', 'custom'];

/** Resolves ?range=today|week|month|year|custom&from=&to= into a business-date range. */
function resolveRange({ range, from, to } = {}, tz = DEFAULT_TZ, fallback = 'month') {
  const t = today(tz);
  const { y, m } = partsInTz(new Date(), tz);
  const preset = PRESETS.includes(range) ? range : fallback;
  if (preset === 'custom' && isValidDate(from) && isValidDate(to) && from <= to) return { range: 'custom', from, to };
  if (preset === 'today') return { range: 'today', from: t, to: t };
  if (preset === 'week') {
    const [yy, mm, dd] = t.split('-').map(Number);
    const dow = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay(); // 0 = Sunday
    const monday = addDays(t, -((dow + 6) % 7));
    return { range: 'week', from: monday, to: t };
  }
  if (preset === 'year') return { range: 'year', from: `${y}-01-01`, to: t };
  return { range: 'month', from: `${y}-${pad(m)}-01`, to: t };
}

module.exports = { DEFAULT_TZ, today, addDays, diffDays, isValidDate, utcBounds, resolveRange, PRESETS };
