const ExcelJS = require('exceljs');
const Calc = require('../renderer/calc');

async function buildWorkbook(records, { eventIds, from, to }) {
  const book = new ExcelJS.Workbook();
  // The Classes tab is not a stored event.
  const classes = { id: 'classes', type: 'event', data: { name: 'Classes', kind: 'Classes' } };
  const kits = { id: 'kits', type: 'event', data: { name: 'Kits', kind: 'Kits' } };
  // Exporting the Kits tab takes what it shows: every stall's "Kits" entries, its own, and all buyers.
  if (eventIds.length === 1 && eventIds[0] === 'kits') {
    const isKit = r => (r.data.labels || []).some(l => /^kits$|^kit sale$/i.test(l));
    records = records.filter(r => !['income', 'expense', 'topay'].includes(r.type) || r.eventId === 'kits' || (r.type !== 'topay' && isKit(r)));
    eventIds = ['classes', 'kits', ...records.filter(r => r.type === 'event').map(r => r.id)];
  }
  const events = [classes, kits, ...records.filter(r => r.type === 'event')].filter(r => eventIds.includes(r.id));
  const nameOf = id => (events.find(e => e.id === id) || { data: {} }).data.name || '';

  const addSheet = (title, columns, rows) => {
    const sheet = book.addWorksheet(title);
    sheet.columns = columns.map(header => ({ header, width: 20 }));
    // Real Excel dates, so they sort and filter properly.
    rows.forEach(row => sheet.addRow(row.map(v => /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00Z') : v)));
    sheet.eachRow(row => row.eachCell(cell => { if (cell.value instanceof Date) cell.numFmt = 'dd/mm/yyyy'; }));
    sheet.getRow(1).font = { bold: true };
  };

  addSheet('Summary', ['Event', 'Type', 'Money in', 'Money out', 'Cash profit'],
    events.map(e => {
      const s = Calc.stats(records, [e.id], from, to);
      return [e.data.name, e.data.kind, s.received, s.spent, s.profit];
    }));

  const all = Calc.stats(records, eventIds, from, to);
  const section = (title, key, list, base) => {
    const fields = records.filter(r => r.type === 'field' && !r.data.builtin && (r.eventId === 'shared' || (r.data.section === key && eventIds.includes(r.eventId))));
    const labels = [...new Set(fields.map(f => f.data.label))];
    addSheet(title, ['Event', ...base.map(b => b[0]), ...labels], list.map(r => [
      nameOf(r.eventId),
      ...base.map(b => b[1](r)),
      ...labels.map(label => {
        const f = fields.find(x => (x.eventId === r.eventId || x.eventId === 'shared') && x.data.label === label && (r.data.custom || {})[x.id] !== undefined);
        return f ? (r.data.custom || {})[f.id] ?? '' : '';
      })
    ]));
  };
  const get = k => r => r.data[k] ?? '';
  // Expense quantities are typed as text so that "-" is allowed; numbers go in as numbers.
  const quantity = r => Number(r.data.quantity) || (r.data.quantity ?? '');
  const labels = r => [...new Set([...(r.data.labels || [r.data.label, r.data.category]), r.data.activity].filter(Boolean).map(l => l === 'Kit sale' ? 'Kits' : l))].join(', ');
  const nameOfPerson = p => p ? p.data.child || p.data.parent : '';

  section('Expenses', 'expense', all.expenses, [['Date', get('date')], ['Item', get('item')], ['Quantity', quantity], ['Rate', get('rate')], ['Amount', get('amount')],
    ['Paid by', get('paidBy')], ['Labels', labels], ['Groups', get('group')], ['Notes', get('notes')]]);
  section('Income', 'income', all.income, [['Date', get('date')], ['Source', get('source')],
    ['Who paid', r => nameOfPerson(records.find(p => p.id === r.data.personId)) || r.data.payer || ''],
    ['Quantity', quantity], ['Amount', get('amount')], ['Labels', labels], ['Groups', get('group')], ['Notes', get('notes')]]);
  section('To pay', 'topay', records.filter(r => r.type === 'topay' && eventIds.includes(r.eventId)), [['Pay to', get('payee')], ['For what', get('what')],
    ['Amount', get('amount')], ['Pay by', get('due')], ['Paid', r => r.data.paid ? 'Yes' : 'No'], ['Labels', labels], ['Groups', get('group')]]);
  for (const [title, type] of [['Kit buyers', 'buyer'], ['Class students', 'student']]) {
    section(title, type, records.filter(r => r.type === type && eventIds.includes(r.eventId)), [["Child's name", get('child')],
      ["Parent's name", get('parent')], ['Phone', get('phone')], ['Age', get('age')],
      ['Paid', r => all.income.filter(i => i.data.personId === r.id).reduce((sum, i) => sum + Calc.num(i.data.amount), 0)],
      ['Labels', labels], ['Groups', get('group')], ['Notes', get('notes')]]);
  }
  return book;
}

const shown = v => v instanceof Date ? v.toISOString().slice(0, 10).split('-').reverse().join('/') : String(v ?? '');
const rowsOf = sheet => {
  const out = [];
  sheet.eachRow(row => out.push(Array.from({ length: sheet.columnCount }, (_, i) => row.getCell(i + 1).value)));
  return out;
};

// One CSV per sheet that has entries. Text that a spreadsheet would run as a formula is quoted with '.
function toCsv(book) {
  const field = v => {
    let t = shown(v);
    if (typeof v === 'string' && /^([=+@]|-[^\d])/.test(t)) t = "'" + t;
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return book.worksheets.filter(s => s.rowCount > 1)
    .map(s => ({ name: s.name, text: '\uFEFF' + rowsOf(s).map(r => r.map(field).join(',')).join('\r\n') + '\r\n' }));
}

// A printable page, turned into the PDF.
function toHtml(book, title) {
  const esc = v => shown(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const tables = book.worksheets.filter(s => s.rowCount > 1).map(s => {
    const [head, ...rows] = rowsOf(s);
    const line = (r, tag) => `<tr>${r.map(v => `<${tag}${typeof v === 'number' ? ' class="n"' : ''}>${esc(v)}</${tag}>`).join('')}</tr>`;
    return `<h2>${esc(s.name)}</h2><table><thead>${line(head, 'th')}</thead><tbody>${rows.map(r => line(r, 'td')).join('')}</tbody></table>`;
  });
  return `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>
body { font: 11px "Segoe UI", sans-serif; color: #1d2a44; } h1 { color: #1f4e9c; font-size: 18px; } h2 { color: #1f4e9c; font-size: 14px; margin: 18px 0 6px; }
table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #ccc4ac; padding: 3px 5px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { background: #eef2fa; } thead { display: table-header-group; } tr { break-inside: avoid; } .n { text-align: right; }
</style><h1>${esc(title)}</h1>${tables.join('')}`;
}

module.exports = { buildWorkbook, toCsv, toHtml };
