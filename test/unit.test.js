const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Store = require('../src/store');
const { Sync, parseConfig } = require('../src/sync');
const Calc = require('../renderer/calc');
const { buildWorkbook } = require('../src/export');

const tmp = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'trk-')));

// Minimal stand-in for Firebase Auth and Firestore.
function fakeCloud() {
  const docs = new Map();
  let clock = 0;
  return async (url, opts) => {
    const ok = body => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('signInWithPassword')) return ok({ idToken: 't', refreshToken: 'r', expiresIn: '3600' });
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
  await sync.signIn('apiKey: "k", projectId: "demo-x"', 'a@b.c', 'pw');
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

test('totals, kit stock, restore and reload', async () => {
  const s = tmp();
  const ev = s.put({ type: 'event', data: { name: 'Stall', kind: 'Stall' } });
  const kit = s.put({ type: 'kit', eventId: ev, data: { name: 'Bot', cost: 200, price: 350, built: 10 } });
  s.put({ type: 'expense', eventId: ev, data: { date: '2026-12-01', amount: 2000 } });
  const inc = s.put({ type: 'income', eventId: ev, data: { date: '2026-12-02', amount: 1400, kitId: kit, quantity: 4 } });
  const t = Calc.stats(s.live(), [ev]);
  assert.deepEqual([t.received, t.spent, t.profit, t.stockValue, t.profitWithStock], [1400, 2000, -600, 1200, 600]);
  assert.equal(Calc.stats(s.live(), [ev], '2026-12-02', '').spent, 0);

  const backup = JSON.parse(JSON.stringify(s.data));
  s.remove(inc);
  assert.equal(s.restore(backup), 1);
  assert.equal(new Store(s.dir).live().length, 4);

  const book = await buildWorkbook(s.live(), { eventIds: [ev], from: '', to: '' });
  assert.deepEqual(book.worksheets.map(w => w.name), ['Summary', 'Expenses', 'Income', 'Kits']);
  assert.ok((await book.xlsx.writeBuffer()).byteLength > 0);
});

test('reads a pasted firebase config', () => {
  assert.deepEqual(parseConfig('const firebaseConfig = {\n apiKey: "AIzaX",\n projectId: "my-stall",\n};'), { apiKey: 'AIzaX', projectId: 'my-stall' });
  assert.throws(() => parseConfig('hello'));
});
