const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Store = require('../src/store');
const dataDir = require('../src/datadir');
const { Sync, parseConfig } = require('../src/sync');
const { googleIdToken } = require('../src/google');
const Calc = require('../renderer/calc');
const { buildWorkbook } = require('../src/export');

const tmp = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'trk-')));

// Minimal stand-in for Firebase Auth and Firestore.
function fakeCloud() {
  const docs = new Map();
  let clock = 0;
  return async (url, opts) => {
    const ok = body => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('signInWithIdp')) return ok({ idToken: 't', refreshToken: 'r', expiresIn: '3600', email: 'a@example.com' });
    const body = JSON.parse(opts.body);
    if (url.endsWith(':commit')) {
      const at = new Date(++clock * 1000).toISOString();
      for (const w of body.writes) docs.set(w.update.name, { ...w.update, fields: { ...w.update.fields, syncedAt: { timestampValue: at } } });
      return ok({});
    }
    const after = body.structuredQuery.where?.fieldFilter.value.timestampValue || '';
    return ok([...docs.values()].filter(d => d.fields.syncedAt.timestampValue > after)
      .sort((a, b) => a.fields.syncedAt.timestampValue.localeCompare(b.fields.syncedAt.timestampValue))
      .map(document => ({ document })));
  };
}

const laptop = async cloud => {
  const store = tmp();
  let saved = {};
  const sync = new Sync(store, { get: () => saved, set: p => { saved = { ...saved, ...p }; } }, () => {}, cloud);
  await sync.signIn({ config: 'apiKey: "k", projectId: "demo-x"', clientId: 'id', clientSecret: 'secret' }, async () => 'google-token');
  return { store, sync };
};

test('two laptops share adds, edits and deletes', async () => {
  const cloud = fakeCloud();
  const a = await laptop(cloud);
  const b = await laptop(cloud);
  const ev = a.store.put({ type: 'event', data: { name: 'Stall', kind: 'Stall' } });
  const ex = a.store.put({ type: 'expense', eventId: ev, data: { amount: 100 } });
  await a.sync.run(); await b.sync.run();
  assert.equal(b.store.live().length, 2);

  b.store.put({ id: ex, type: 'expense', eventId: ev, data: { amount: 250 } });
  await b.sync.run(); await a.sync.run();
  assert.equal(a.store.data.records[ex].data.amount, 250);

  a.store.remove(ev);
  await a.sync.run(); await b.sync.run();
  assert.equal(b.store.live().length, 0);
});

test('totals, restore and reload', async () => {
  const s = tmp();
  const ev = s.put({ type: 'event', data: { name: 'Stall', kind: 'Stall' } });
  s.put({ type: 'expense', eventId: ev, data: { date: '2026-12-01', amount: 2000 } });
  const inc = s.put({ type: 'income', eventId: ev, data: { date: '2026-12-02', amount: 1400 } });
  const t = Calc.stats(s.live(), [ev]);
  assert.deepEqual([t.received, t.spent, t.profit], [1400, 2000, -600]);
  assert.equal(Calc.stats(s.live(), [ev], '2026-12-02', '').spent, 0);

  const backup = JSON.parse(JSON.stringify(s.data));
  s.remove(inc);
  assert.equal(s.restore(backup), 1);
  assert.equal(new Store(s.dir).live().length, 3);

  const book = await buildWorkbook(s.live(), { eventIds: [ev], from: '', to: '' });
  assert.deepEqual(book.worksheets.map(w => w.name), ['Summary', 'Expenses', 'Income', 'To pay', 'Kit buyers', 'Class students']);
  assert.ok((await book.xlsx.writeBuffer()).byteLength > 0);
});

test('data folder: copies old data once, falls back without the drive', () => {
  const old = tmp(); old.put({ type: 'event', data: { name: 'x' } });
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'trk-d-')), 'data');
  assert.equal(dataDir(old.dir, target), target);
  assert.equal(new Store(target).live().length, 1);
  assert.equal(dataDir(old.dir, path.join(old.file, 'nope')), old.dir);
});

test('changing folder keeps entries from both places', () => {
  const a = tmp(); a.put({ type: 'event', data: { name: 'here' } });
  const b = tmp(); b.put({ type: 'event', data: { name: 'there' } });
  const oldDir = a.dir;
  a.moveTo(b.dir);
  assert.equal(a.dir, b.dir);
  assert.deepEqual(new Store(b.dir).live().map(r => r.data.name).sort(), ['here', 'there']);
  assert.equal(new Store(oldDir).live().length, 1);
});

test('a sync asked for during another reports what both received', async () => {
  const { sync } = await laptop(fakeCloud());
  const found = [0, 1]; // nothing the first time, one entry the second
  sync.cycle = async () => found.shift();
  const first = sync.run();
  sync.run();
  assert.equal(await first, 1);
});

test('a damaged data file is filled in again from the latest copy', () => {
  const s = tmp();
  s.put({ type: 'event', data: { name: 'Stall' } });
  s.snapshot('auto');
  fs.writeFileSync(s.file, '{bad');
  const after = new Store(s.dir);
  assert.ok(after.loadError);
  after.recover();
  assert.equal(after.loadError, undefined);
  assert.equal(new Store(s.dir).live().length, 1);
});

test('with a date filter, entries without a date are left out either way', () => {
  const records = [{ type: 'expense', eventId: 'e', data: { date: '', amount: 7 } }];
  assert.equal(Calc.stats(records, ['e']).spent, 7);
  assert.equal(Calc.stats(records, ['e'], '2026-01-01', '').spent, 0);
  assert.equal(Calc.stats(records, ['e'], '', '2026-12-31').spent, 0);
});

test('reads a pasted firebase config', () => {
  assert.deepEqual(parseConfig('const firebaseConfig = {\n apiKey: "AIzaX",\n projectId: "my-stall",\n};'), { apiKey: 'AIzaX', projectId: 'my-stall' });
  assert.throws(() => parseConfig('hello'));
});

test('google sign-in accepts only its own reply and returns the token', async () => {
  let sent;
  const token = await googleIdToken({
    clientId: 'id', clientSecret: 'secret',
    open: async url => {
      const q = new URL(url).searchParams;
      assert.equal((await fetch(`${q.get('redirect_uri')}/?code=bad&state=wrong`)).status, 404);
      await fetch(`${q.get('redirect_uri')}/?code=good&state=${q.get('state')}`);
    },
    fetchFn: async (_url, opts) => {
      sent = new URLSearchParams(opts.body);
      return { ok: true, json: async () => ({ id_token: 'google-token' }) };
    }
  });
  assert.equal(token, 'google-token');
  assert.equal(sent.get('code'), 'good');
});

test('google sign-in reports a cancel', async () => {
  await assert.rejects(googleIdToken({
    clientId: 'id', clientSecret: 'secret',
    open: async url => {
      const q = new URL(url).searchParams;
      await fetch(`${q.get('redirect_uri')}/?error=access_denied&state=${q.get('state')}`);
    }
  }), /cancelled/);
});

test('class entries made under a stall move to the Classes tab once', () => {
  const s = tmp();
  const ev = s.put({ type: 'event', data: { name: 'Stall', kind: 'Stall' } });
  const student = s.put({ type: 'student', eventId: ev, data: { child: 'Sample' } });
  s.put({ type: 'income', eventId: ev, data: { amount: 500, personId: student } });
  const sale = s.put({ type: 'income', eventId: ev, data: { amount: 350, labels: ['Kit sale'] } });
  assert.equal(s.moveClasses(), 2);
  assert.equal(s.moveClasses(), 0);
  assert.equal(s.data.records[sale].eventId, ev);
  assert.equal(Calc.stats(s.live(), ['classes']).received, 500);
});

test('import: reads old and new spreadsheet kinds and matches the columns', () => {
  const XLSX = require('xlsx');
  const ImportMap = require('../renderer/importmap');
  const { readSheets } = require('../src/import');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trk-imp-'));
  const rows = [['Date', 'Item name', 'Qty', 'Price', 'Total'], [new Date(Date.UTC(2026, 11, 5)), 'Sample part', 4, 25, 100]];
  for (const kind of ['xlsx', 'xls', 'ods']) {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows, { cellDates: true }), 'Expenses');
    const file = path.join(dir, 'sample.' + kind);
    fs.writeFileSync(file, XLSX.write(book, { type: 'buffer', bookType: kind }));
    const [sheet] = readSheets(file);
    assert.deepEqual(sheet.rows[0].cells, ['2026-12-05', 'Sample part', '4', '25', '100'], kind);
  }
  fs.writeFileSync(path.join(dir, 'sample.csv'), 'Date,Item\n05/12/2026,Sample part\n');
  assert.equal(ImportMap.toDate(readSheets(path.join(dir, 'sample.csv'))[0].rows[0].cells[0]), '2026-12-05');
  assert.deepEqual(ImportMap.guess('expense', rows[0]), ['date', 'item', 'quantity', 'rate', 'amount']);
  assert.equal(ImportMap.sheetType('Sheet1', ["Child's name", 'Class', 'Phone']), 'student');
  assert.equal(ImportMap.toNumber('₹1,500/-'), '1500');
  assert.equal(ImportMap.toDate('31/02/2026'), null);
});

test('restoring a version puts entries back, for the other laptop too', async () => {
  const cloud = fakeCloud();
  const a = await laptop(cloud);
  const b = await laptop(cloud);
  const kept = a.store.put({ type: 'expense', eventId: 'e', data: { amount: 100 } });
  a.store.snapshot('before-import');
  const version = a.store.versions().find(v => v.reason === 'before-import');
  assert.equal(version.entries, 1);
  a.store.put({ id: kept, type: 'expense', eventId: 'e', data: { amount: 999 } });
  const extra = a.store.put({ type: 'expense', eventId: 'e', data: { amount: 5 } });
  await a.sync.run(); await b.sync.run();

  assert.equal(a.store.rollback(version.name), 2);
  await a.sync.run(); await b.sync.run();
  assert.equal(b.store.data.records[kept].data.amount, 100);
  assert.equal(b.store.data.records[extra].deleted, true);
  assert.ok(a.store.versions().some(v => v.reason === 'before-restore'));
});

test('monthly totals keep quiet months and count entries without a date', () => {
  const at = (date, amount) => ({ data: { date, amount } });
  const { months, undated } = Calc.monthly([at('2026-11-02', 100), at('2027-01-05', 50), at('', 9)], [at('2026-11-30', 40)]);
  assert.deepEqual(months, [{ month: '2026-11', in: 100, out: 40 }, { month: '2026-12', in: 0, out: 0 }, { month: '2027-01', in: 50, out: 0 }]);
  assert.equal(undated, 1);
});
