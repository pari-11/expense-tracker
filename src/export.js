const ExcelJS = require('exceljs');
const Calc = require('../renderer/calc');

async function buildWorkbook(records, { eventIds, from, to }) {
  const book = new ExcelJS.Workbook();
  const events = records.filter(r => r.type === 'event' && eventIds.includes(r.id));
  const nameOf = id => (events.find(e => e.id === id) || { data: {} }).data.name || '';

  const addSheet = (title, columns, rows) => {
    const sheet = book.addWorksheet(title);
    sheet.columns = columns.map(header => ({ header, width: 20 }));
    rows.forEach(row => sheet.addRow(row));
    sheet.getRow(1).font = { bold: true };
  };

  addSheet('Summary', ['Event', 'Type', 'Money in', 'Money out', 'Cash profit', 'Unsold kit value', 'Profit with stock'],
    events.map(e => {
      const s = Calc.stats(records, [e.id], from, to);
      const dated = from || to;
      return [e.data.name, e.data.kind, s.received, s.spent, s.profit, dated ? '' : s.stockValue, dated ? '' : s.profitWithStock];
    }));

  const all = Calc.stats(records, eventIds, from, to);
  const section = (title, key, list, base) => {
    const fields = records.filter(r => r.type === 'field' && r.data.section === key && eventIds.includes(r.eventId));
    const labels = [...new Set(fields.map(f => f.data.label))];
    addSheet(title, ['Event', ...base.map(b => b[0]), ...labels], list.map(r => [
      nameOf(r.eventId),
      ...base.map(b => b[1](r)),
      ...labels.map(label => {
        const f = fields.find(x => x.eventId === r.eventId && x.data.label === label);
        return f ? (r.data.custom || {})[f.id] ?? '' : '';
      })
    ]));
  };
  const get = k => r => r.data[k] ?? '';

  section('Expenses', 'expense', all.expenses, [['Date', get('date')], ['Item', get('item')], ['Amount', get('amount')],
    ['Category', get('category')], ['Activity', get('activity')], ['Paid by', get('paidBy')], ['Notes', get('notes')]]);
  section('Income', 'income', all.income, [['Date', get('date')], ['Source', get('source')],
    ['Kit', r => (records.find(k => k.id === r.data.kitId) || { data: {} }).data.name || ''],
    ['Quantity', get('quantity')], ['Amount', get('amount')], ['Activity', get('activity')], ['Notes', get('notes')]]);
  section('Kits', 'kit', all.kits, [['Kit', get('name')], ['Parts cost per kit', get('cost')], ['Selling price', get('price')],
    ['Built', get('built')], ['Sold', r => Calc.kitStats(records, r).sold], ['Left', r => Calc.kitStats(records, r).left]]);
  return book;
}

module.exports = { buildWorkbook };
