'use strict';

const v = require('../../src/utils/validation');
const fmt = require('../../src/utils/format');
const dates = require('../../src/utils/dates');
const { scrub } = require('../../src/services/auditService');
const { parseList, likeParam } = require('../../src/utils/listing');
const exporters = require('../../src/modules/reports/exporters');

describe('input validation', () => {
  const schema = v.z.object({ qty: v.dec(3, { gt: 0, label: 'Quantity' }), price: v.dec(2, { max: 1000, label: 'Price' }), when: v.date('Date'), id: v.id('Item') });
  const ok = { qty: '1.5', price: '10.25', when: '2026-02-28', id: '7' };

  test('accepts well-formed values and keeps decimals as strings', () => {
    expect(v.parse(schema, ok)).toEqual({ qty: '1.5', price: '10.25', when: '2026-02-28', id: 7 });
  });

  test.each([
    ['zero quantity', { qty: '0' }, 'qty'], ['negative quantity', { qty: '-1' }, 'qty'], ['too many decimals', { qty: '1.2345' }, 'qty'],
    ['letters', { qty: 'abc' }, 'qty'], ['exponent notation', { qty: '1e5' }, 'qty'], ['comma separated', { price: '1,000' }, 'price'],
    ['above maximum', { price: '1000.01' }, 'price'], ['impossible date', { when: '2026-02-30' }, 'when'], ['bad date format', { when: '28/02/2026' }, 'when'],
    ['missing id', { id: '' }, 'id'], ['non-integer id', { id: '1.5' }, 'id'],
  ])('rejects %s', (label, patch, field) => {
    try {
      v.parse(schema, { ...ok, ...patch });
      throw new Error('expected a validation error');
    } catch (e) {
      expect(e.code).toBe('VALIDATION_FAILED');
      expect(e.fieldErrors[field]).toBeTruthy();
    }
  });

  test('unknown keys are stripped (mass assignment)', () => {
    expect(v.parse(schema, { ...ok, is_admin: '1', id_override: '9' })).not.toHaveProperty('is_admin');
  });

  test('form row arrays ignore blank rows', () => {
    expect(v.toRows([{ a: '' }, { a: '1' }, null])).toEqual([{ a: '1' }]);
    expect(v.toRows({ 0: { a: '1' }, 25: { a: '2' } })).toHaveLength(2);
  });
});

describe('formatting (Philippine locale)', () => {
  test('peso amounts and quantities', () => {
    expect(fmt.peso('1234567.5')).toBe('₱1,234,567.50');
    expect(fmt.peso('-50')).toBe('-₱50.00');
    expect(fmt.qty('1250.500')).toBe('1,250.5');
    expect(fmt.qty('1000')).toBe('1,000');
    expect(fmt.weight('12500')).toBe('12,500 kg (12.5 MT)');
    expect(fmt.plain('1000')).toBe('1000');
    expect(fmt.plain('1250.500')).toBe('1250.5');
  });

  test('dates use DD MMM YYYY and UTC timestamps display in Asia/Manila', () => {
    expect(fmt.date('2026-10-26')).toBe('26 Oct 2026');
    expect(fmt.datetime('2026-10-26 16:30:00')).toBe('27 Oct 2026, 12:30 AM');
    expect(fmt.localDate('2026-10-26 16:30:00')).toBe('2026-10-27');
  });

  test('esc encodes HTML', () => {
    expect(fmt.esc('<a href="x">&\'</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  });
});

describe('business dates', () => {
  test('Manila business day maps to UTC bounds', () => {
    expect(dates.utcBounds('2026-10-26', '2026-10-26', 'Asia/Manila')).toEqual({ start: '2026-10-25 16:00:00', end: '2026-10-26 16:00:00' });
  });
  test('ranges and helpers', () => {
    expect(dates.addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(dates.diffDays('2026-01-01', '2026-03-01')).toBe(59);
    expect(dates.isValidDate('2028-02-29')).toBe(true);
    expect(dates.isValidDate('2026-02-29')).toBe(false);
    const r = dates.resolveRange({ range: 'custom', from: '2026-01-01', to: '2026-01-31' });
    expect(r).toEqual({ range: 'custom', from: '2026-01-01', to: '2026-01-31' });
    expect(dates.resolveRange({ range: 'custom', from: '2026-02-01', to: '2026-01-01' }).range).toBe('month');
  });
});

describe('listing and audit safety', () => {
  test('sort keys are whitelisted and paging values are bounded', () => {
    const l = parseList({ sort: 'name; DROP TABLE users', dir: 'sideways', page: '-5', size: '9999' }, { sorts: { name: 'p.name' }, defaultSort: 'name' });
    expect(l.orderBy).toBe('p.name DESC');
    expect(l.limitSql).toBe('LIMIT 25 OFFSET 0');
    expect(likeParam('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });

  test('passwords, tokens and session data are redacted from audit snapshots', () => {
    expect(scrub({ username: 'a', password: 'x', nested: { reset_token: 't', password_hash: 'h', amount: '1' }, list: [{ session_id: 's' }] }))
      .toEqual({ username: 'a', password: '[redacted]', nested: { reset_token: '[redacted]', password_hash: '[redacted]', amount: '1' }, list: [{ session_id: '[redacted]' }] });
  });
});

describe('report export', () => {
  const result = {
    columns: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' }, { key: 'status', label: 'Status', type: 'enum' }],
    rows: [{ name: '=HYPERLINK("http://evil")', amount: '-5.00', status: 'PARTIALLY_PAID' }, { name: 'Dela Cruz, "Juan"', amount: '1234.50', status: 'PAID' }],
    totals: { amount: '1229.50' },
  };
  const meta = { company: 'Mill', title: 'Test', period: 'p', generated: 'g', user: 'u' };

  test('CSV neutralises spreadsheet formulas, quotes fields and keeps numbers numeric', () => {
    const csv = exporters.toCsv(meta, result, 'Asia/Manila');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).toContain(',-5.00,');
    expect(csv).toContain('"Dela Cruz, ""Juan"""');
    expect(csv).toMatch(/Total,1229\.50/);
  });

  test('screen/PDF display formats by column type', () => {
    expect(exporters.display('money', '1234.5', 'Asia/Manila')).toBe('₱1,234.50');
    expect(exporters.display('money', '1234.5', 'Asia/Manila', 'PHP ')).toBe('PHP 1,234.50');
    expect(exporters.display('enum', 'PARTIALLY_PAID')).toBe('Partially paid');
    expect(exporters.display('pct', null)).toBe('—');
  });

  test('Excel and PDF files are generated', async () => {
    const xlsx = Buffer.from(await exporters.toXlsx(meta, result, 'Asia/Manila'));
    expect(xlsx.subarray(0, 2).toString()).toBe('PK');
    const pdf = await exporters.toPdf(meta, result, 'Asia/Manila');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
