// Reads .xlsx, .xls, .xlsm, .xlsb, .ods, .csv and .tsv files into plain text cells, and makes the blank template.
const fs = require('fs');
const XLSX = require('xlsx');
const ExcelJS = require('exceljs');
const { FIELDS } = require('../renderer/importmap');

const EXTENSIONS = ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods', 'csv', 'tsv'];

// Excel stores a date as a time of day; half a day is added so a small offset cannot change the date.
const text = v => v instanceof Date ? new Date(v.getTime() + 43200000).toISOString().slice(0, 10) : String(v ?? '').trim();

function readSheets(file) {
  // Text files are read as typed, so 05/12/2026 is not turned into 12 May.
  const book = /\.(csv|tsv|txt)$/i.test(file)
    ? XLSX.read(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), { type: 'string', raw: true })
    : XLSX.read(fs.readFileSync(file), { cellDates: true });
  return book.SheetNames.map(name => {
    const all = XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, raw: true, defval: '', blankrows: true }).map(r => r.map(text));
    const top = all.findIndex(r => r.filter(Boolean).length >= 2); // the heading row
    if (top < 0) return null;
    const rows = all.slice(top + 1).map((cells, i) => ({ line: top + i + 2, cells })).filter(r => r.cells.some(Boolean));
    return { name, headers: all[top], rows };
  }).filter(s => s && s.rows.length);
}

function templateBook() {
  const book = new ExcelJS.Workbook();
  for (const [title, type] of [['Expenses', 'expense'], ['Income', 'income'], ['Kit buyers', 'buyer'], ['Class students', 'student']]) {
    const sheet = book.addWorksheet(title);
    sheet.columns = FIELDS[type].map(f => ({ header: f[1], width: 20 }));
    sheet.getRow(1).font = { bold: true };
  }
  return book;
}

module.exports = { readSheets, templateBook, EXTENSIONS };
