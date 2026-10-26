'use strict';

/** CSV, Excel and PDF renderers for a report result ({ columns, rows, totals, summary, notes }). */
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const fmt = require('../../utils/format');

const NUMERIC = new Set(['money', 'qty', 'pct', 'int']);

/** Display text for one cell (screen and PDF). The PDF core fonts have no peso glyph, so PDF passes symbol 'PHP '. */
function display(type, v, tz, symbol = '₱') {
  if (v === null || v === undefined || v === '') return type === 'pct' ? '—' : '';
  switch (type) {
    case 'money': return fmt.peso(v, symbol);
    case 'qty': return fmt.qty(v);
    case 'pct': return fmt.pct(v);
    case 'int': return fmt.number(v, 0);
    case 'date': return fmt.date(v);
    case 'datetime': return fmt.datetime(v, tz);
    case 'enum': return fmt.label(v);
    default: return String(v);
  }
}

/** Raw value for CSV/Excel: numbers stay numeric strings; dates ISO. */
function raw(type, v, tz) {
  if (v === null || v === undefined) return '';
  if (type === 'datetime') return `${fmt.localDate(v, tz)} ${fmt.datetime(v, tz).split(', ')[1] || ''}`.trim();
  if (type === 'date') return String(v).slice(0, 10);
  return String(v);
}

// Spreadsheet formula injection: text starting with = + - @ (or tab/CR) is prefixed with an apostrophe.
const neutralize = (s) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

function toCsv(meta, result, tz) {
  const esc = (s) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [];
  lines.push(esc(neutralize(`${meta.company} — ${meta.title}`)));
  lines.push(esc(neutralize(meta.period)));
  lines.push('');
  lines.push(result.columns.map((c) => esc(c.label)).join(','));
  for (const r of result.rows) {
    lines.push(result.columns.map((c) => {
      const val = raw(c.type, r[c.key], tz);
      return esc(NUMERIC.has(c.type) ? val : neutralize(val));
    }).join(','));
  }
  if (result.totals) lines.push(result.columns.map((c, i) => (i === 0 ? 'Total' : esc(result.totals[c.key] !== undefined && result.totals[c.key] !== null ? String(result.totals[c.key]) : ''))).join(','));
  // UTF-8 BOM so Excel opens accented names and the peso sign correctly.
  return `﻿${lines.join('\r\n')}\r\n`;
}

async function toXlsx(meta, result, tz) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'RiceMill Pro';
  wb.created = new Date();
  const ws = wb.addWorksheet(meta.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '));
  ws.addRow([`${meta.company} — ${meta.title}`]).font = { bold: true, size: 13 };
  ws.addRow([meta.period]);
  ws.addRow([`Generated ${meta.generated} by ${meta.user}`]).font = { italic: true, color: { argb: 'FF666666' } };
  ws.addRow([]);
  const header = ws.addRow(result.columns.map((c) => c.label));
  header.font = { bold: true };
  header.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F0EA' } }; });
  const numFmt = { money: '#,##0.00', qty: '#,##0.###', pct: '0.00', int: '#,##0' };
  const cellValue = (c, v) => {
    if (v === null || v === undefined || v === '') return null;
    if (NUMERIC.has(c.type)) return Number(v);
    return raw(c.type, v, tz);
  };
  for (const r of result.rows) {
    const row = ws.addRow(result.columns.map((c) => cellValue(c, r[c.key])));
    if (r.strong) row.font = { bold: true };
  }
  if (result.totals) {
    const row = ws.addRow(result.columns.map((c, i) => (i === 0 ? 'Total' : cellValue(c, result.totals[c.key]))));
    row.font = { bold: true };
  }
  result.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (numFmt[c.type]) col.numFmt = numFmt[c.type];
    col.width = Math.min(45, Math.max(10, c.label.length + 2, ...result.rows.slice(0, 200).map((r) => String(r[c.key] ?? '').length + 2)));
  });
  if (result.summary && result.summary.length) {
    ws.addRow([]);
    for (const [label, value, type] of result.summary) {
      const row = ws.addRow([label, NUMERIC.has(type) ? Number(value || 0) : value]);
      if (numFmt[type]) row.getCell(2).numFmt = numFmt[type];
    }
  }
  if (result.notes) { ws.addRow([]); result.notes.forEach((n) => ws.addRow([n]).font = { italic: true }); }
  return wb.xlsx.writeBuffer();
}

function toPdf(meta, result, tz) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: result.columns.length > 6 ? 'landscape' : 'portrait', margin: 36, info: { Title: meta.title, Author: meta.company } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const fontSize = result.columns.length > 10 ? 6.5 : 8;
    const cellText = (c, v) => display(c.type, v, tz, 'PHP ');

    // Column widths proportional to content length, numeric columns right-aligned.
    const weights = result.columns.map((c) => Math.min(30, Math.max(c.label.length, ...result.rows.slice(0, 100).map((r) => cellText(c, r[c.key]).length), 4)));
    const totalW = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => (w / totalW) * width);

    doc.font('Helvetica-Bold').fontSize(14).text(meta.company);
    doc.font('Helvetica-Bold').fontSize(11).text(meta.title);
    doc.font('Helvetica').fontSize(8).fillColor('#555').text(`${meta.period} · Generated ${meta.generated} by ${meta.user}`).fillColor('#000');
    doc.moveDown(0.6);

    const drawRow = (cells, { bold = false, fill = null, header = false } = {}) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
      const heights = cells.map((t, i) => doc.heightOfString(t, { width: widths[i] - 4 }));
      const h = Math.max(...heights) + 4;
      if (doc.y + h > doc.page.height - doc.page.margins.bottom) {
        doc.addPage();
        doc.y = doc.page.margins.top;
        if (!header) drawHeader();
      }
      const y = doc.y;
      if (fill) doc.rect(left, y, width, h).fill(fill).fillColor('#000');
      let x = left;
      cells.forEach((t, i) => {
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize)
          .text(t, x + 2, y + 2, { width: widths[i] - 4, align: NUMERIC.has(result.columns[i].type) ? 'right' : 'left' });
        x += widths[i];
      });
      doc.moveTo(left, y + h).lineTo(left + width, y + h).lineWidth(0.3).strokeColor('#cccccc').stroke();
      doc.x = left;
      doc.y = y + h;
    };
    function drawHeader() { drawRow(result.columns.map((c) => c.label), { bold: true, fill: '#e8f0ea', header: true }); }

    drawHeader();
    for (const r of result.rows) drawRow(result.columns.map((c) => cellText(c, r[c.key])), { bold: Boolean(r.strong) });
    if (result.totals) drawRow(result.columns.map((c, i) => (i === 0 ? 'Total' : cellText(c, result.totals[c.key]))), { bold: true });
    if (!result.rows.length) doc.font('Helvetica').fontSize(9).text('No records for the selected filters.', left, doc.y + 6);

    if (result.summary && result.summary.length) {
      doc.moveDown();
      doc.font('Helvetica-Bold').fontSize(9).text('Summary', left);
      result.summary.forEach(([label, value, type]) => doc.font('Helvetica').fontSize(8).text(`${label}: ${display(type, value, tz, 'PHP ')}`, left));
    }
    if (result.notes && result.notes.length) {
      doc.moveDown();
      result.notes.forEach((n) => doc.font('Helvetica-Oblique').fontSize(7).fillColor('#555').text(n.replace(/₱/g, 'PHP '), left, doc.y, { width }));
    }
    doc.end();
  });
}

module.exports = { display, toCsv, toXlsx, toPdf, NUMERIC };
