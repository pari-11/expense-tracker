const $ = sel => document.querySelector(sel);
let S = { records: [], status: { state: 'off' }, account: null };
const ui = { tab: 'overview', section: 'dashboard', kind: 'All', from: '', to: '', search: '' };

// Builds DOM nodes; text is never treated as HTML.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'width') el.style.width = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(k => k != null && k !== false));
  return el;
}

const money = n => (n < 0 ? '−' : '') + '₹' + Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const niceDate = d => d ? d.split('-').reverse().join('/') : '';
const events = () => S.records.filter(r => r.type === 'event').sort((a, b) => (a.data.created || 0) - (b.data.created || 0));
const customFields = (eventId, section) => S.records
  .filter(r => r.type === 'field' && r.eventId === eventId && r.data.section === section)
  .sort((a, b) => a.data.created - b.data.created);
const used = (key, defaults) => [...new Set([...defaults, ...S.records.map(r => r.data[key]).filter(Boolean)])];

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.style.display = 'block';
  clearTimeout(el.timer);
  el.timer = setTimeout(() => { el.style.display = 'none'; }, 4000);
}
const fail = e => toast(e.message.replace(/^Error invoking remote method '\w+': (Error: )?/, ''));

async function refresh() {
  S = await window.api.state();
  render();
}

// ---------- dialogs ----------
function openModal(title, body, submitText, onSubmit) {
  const modal = $('#modal');
  const error = h('div', { class: 'error' });
  const form = h('form', {
    onsubmit: async e => {
      e.preventDefault();
      try {
        await onSubmit(form);
        if (form.isConnected) modal.close();
        await refresh();
      } catch (err) {
        error.textContent = err.message.replace(/^Error invoking remote method '\w+': (Error: )?/, '');
      }
    }
  }, h('button', { type: 'button', class: 'close', 'aria-label': 'Close', title: 'Close', onclick: () => modal.close() }, '×'),
    h('h2', {}, title), body, error,
    h('div', { class: 'actions' },
      h('button', { type: 'button', onclick: () => modal.close() }, onSubmit ? 'Cancel' : 'Close'),
      onSubmit && h('button', { class: 'primary' }, submitText)));
  modal.replaceChildren(form);
  if (!modal.open) modal.showModal();
  // Start typing in the first field, not on the close button.
  const first = form.querySelector('input, select, textarea');
  if (first) first.focus();
}

const confirmBox = (title, text, action) => openModal(title, h('p', {}, text), 'Delete', action);

function input(spec, value) {
  const attrs = { name: spec.name, required: spec.required };
  let el;
  if (spec.kind === 'select') {
    el = h('select', attrs, spec.options.map(([v, t]) => h('option', { value: v }, t)));
  } else if (spec.kind === 'area') {
    el = h('textarea', { ...attrs, rows: 2 });
  } else {
    const list = spec.suggest && `list-${spec.name}`;
    el = h('input', { ...attrs, type: spec.kind || 'text', list, min: spec.kind === 'number' && !spec.custom ? 0 : null, step: spec.kind === 'number' ? 'any' : null });
  }
  if (value != null) el.value = value;
  return h('label', {}, spec.label + (spec.required ? ' *' : ''), el,
    spec.suggest && h('datalist', { id: `list-${spec.name}` }, spec.suggest.map(v => h('option', { value: v }))));
}

// ---------- sections ----------
const SECTIONS = {
  expense: {
    tab: 'expenses', one: 'expense',
    specs: () => [
      { name: 'date', label: 'Date', kind: 'date', required: true },
      { name: 'item', label: 'Item', required: true },
      { name: 'amount', label: 'Amount (₹)', kind: 'number', required: true },
      { name: 'category', label: 'Category', suggest: used('category', ['Kit parts', 'Raw materials', 'Gifts', 'Stationery', 'Posters & printouts', 'Stall booking', 'Transport', 'Food', 'Other']) },
      { name: 'activity', label: 'Activity', suggest: used('activity', ['Kits', 'Torch competition', 'General']) },
      { name: 'paidBy', label: 'Paid by', suggest: used('paidBy', []) },
      { name: 'notes', label: 'Notes', kind: 'area' }
    ],
    columns: [['Date', r => niceDate(r.data.date)], ['Item', r => r.data.item], ['Category', r => r.data.category], ['Activity', r => r.data.activity], ['Paid by', r => r.data.paidBy], ['Amount', r => money(Calc.num(r.data.amount)), 'num']]
  },
  income: {
    tab: 'income', one: 'income',
    specs: eventId => [
      { name: 'date', label: 'Date', kind: 'date', required: true },
      { name: 'source', label: 'Source', required: true, suggest: used('source', ['Kit sale', 'Registration fee', 'Camp fee', 'Other']) },
      { name: 'kitId', label: 'Kit sold (only for kit sales)', kind: 'select', options: [['', 'None'], ...S.records.filter(r => r.type === 'kit' && r.eventId === eventId).map(k => [k.id, k.data.name])] },
      { name: 'quantity', label: 'Quantity (kits or people)', kind: 'number' },
      { name: 'amount', label: 'Total amount (₹). For a kit sale, leave empty to use price × quantity', kind: 'number' },
      { name: 'activity', label: 'Activity', suggest: used('activity', ['Kits', 'Torch competition', 'General']) },
      { name: 'notes', label: 'Notes', kind: 'area' }
    ],
    columns: [['Date', r => niceDate(r.data.date)], ['Source', r => r.data.source], ['Kit', r => (S.records.find(k => k.id === r.data.kitId) || { data: {} }).data.name], ['Activity', r => r.data.activity], ['Qty', r => r.data.quantity, 'num'], ['Amount', r => money(Calc.num(r.data.amount)), 'num']]
  },
  kit: {
    tab: 'kits', one: 'kit',
    specs: () => [
      { name: 'name', label: 'Kit name', required: true },
      { name: 'cost', label: 'Parts cost per kit (₹)', kind: 'number', required: true },
      { name: 'price', label: 'Selling price per kit (₹)', kind: 'number', required: true },
      { name: 'built', label: 'Number built', kind: 'number', required: true }
    ],
    columns: [['Kit', r => r.data.name], ['Cost per kit', r => money(Calc.num(r.data.cost)), 'num'], ['Price', r => money(Calc.num(r.data.price)), 'num'], ['Built', r => r.data.built, 'num'], ['Sold', r => Calc.kitStats(S.records, r).sold, 'num'], ['Left', r => Calc.kitStats(S.records, r).left, 'num'], ['Value left', r => money(Calc.kitStats(S.records, r).stockValue), 'num']]
  }
};

function editEntry(type, eventId, rec) {
  const section = SECTIONS[type];
  const data = rec ? rec.data : { date: today() };
  const specs = section.specs(eventId);
  const fields = customFields(eventId, type);
  const body = [
    ...specs.map(s => input(s, data[s.name])),
    ...fields.map(f => input({ name: 'c_' + f.id, label: f.data.label, kind: f.data.kind, custom: true }, (data.custom || {})[f.id]))
  ];
  openModal(`${rec ? 'Edit' : 'Add'} ${section.one}`, body, 'Save', async form => {
    const next = { ...data, custom: { ...data.custom } };
    for (const s of specs) {
      const v = form.elements.namedItem(s.name).value.trim();
      next[s.name] = s.kind === 'number' && v !== '' ? Number(v) : v;
    }
    for (const f of fields) next.custom[f.id] = form.elements.namedItem('c_' + f.id).value;
    if (type === 'income' && next.amount === '') {
      const kit = S.records.find(k => k.id === next.kitId);
      if (!kit || !next.quantity) throw new Error('Enter the amount, or choose a kit and quantity.');
      next.amount = Calc.num(kit.data.price) * next.quantity;
    }
    if (type === 'income' && next.kitId && !next.quantity) throw new Error('Enter how many kits were sold.');
    await window.api.put({ id: rec && rec.id, type, eventId, data: next });
  });
}

function editFields(eventId, type) {
  const rows = customFields(eventId, type).map(f => h('div', { class: 'bar' }, h('span', {}, `${f.data.label} (${f.data.kind})`),
    h('button', {
      type: 'button', class: 'small danger push',
      onclick: () => confirmBox('Delete field?', `"${f.data.label}" and what was typed in it will be hidden from this tab.`, async () => { await window.api.remove(f.id); })
    }, 'Delete')));
  openModal(`Your own fields: ${SECTIONS[type].tab}`, [
    ...rows,
    input({ name: 'label', label: 'New field name', required: true }),
    input({ name: 'kind', label: 'What goes in it', kind: 'select', options: [['text', 'Text'], ['number', 'Number'], ['date', 'Date']] })
  ], 'Add field', async form => {
    await window.api.put({ type: 'field', eventId, data: { section: type, label: form.elements.namedItem('label').value.trim(), kind: form.elements.namedItem('kind').value, created: Date.now() } });
  });
}

function editEvent(rec) {
  const others = events();
  openModal(rec ? 'Edit event' : 'New stall or camp', [
    input({ name: 'name', label: 'Name', required: true }, rec && rec.data.name),
    input({ name: 'kind', label: 'Type', required: true, suggest: used('kind', ['Stall', 'Summer camp']).filter(k => !['text', 'number', 'date'].includes(k)) }, rec ? rec.data.kind : 'Stall'),
    !rec && others.length && input({ name: 'copy', label: 'Copy your own fields from', kind: 'select', options: [['', 'Do not copy'], ...others.map(e => [e.id, e.data.name])] })
  ], rec ? 'Save' : 'Create', async form => {
    const data = { ...(rec ? rec.data : { created: Date.now() }), name: form.elements.namedItem('name').value.trim(), kind: form.elements.namedItem('kind').value.trim() };
    if (!data.name || !data.kind) throw new Error('Enter a name and a type.');
    const id = await window.api.put({ id: rec && rec.id, type: 'event', data });
    const from = form.elements.namedItem('copy') && form.elements.namedItem('copy').value;
    if (from) {
      for (const f of S.records.filter(r => r.type === 'field' && r.eventId === from)) {
        await window.api.put({ type: 'field', eventId: id, data: f.data });
      }
    }
    ui.tab = id;
    ui.section = 'dashboard';
  });
}

// ---------- settings ----------
function openSettings() {
  const sync = S.account
    ? [h('p', {}, `Signed in as ${S.account}. ${S.status.message || ''}`),
      h('div', { class: 'bar' },
        h('button', { type: 'button', onclick: async () => { await window.api.syncNow(); await refresh(); openSettings(); } }, 'Sync now'),
        h('button', { type: 'button', onclick: async () => { await window.api.signOut(); await refresh(); openSettings(); } }, 'Sign out'))]
    : [h('p', { class: 'hint' }, S.syncSetUp
      ? 'Press "Sign in with Google". Your browser opens to pick the account. Fill these boxes only to change the setup.'
      : 'To share data between two laptops, fill these in and sign in with Google. The app works without this.'),
      input({ name: 'config', label: 'Firebase config (paste the whole block)', kind: 'area' }),
      input({ name: 'clientId', label: 'Google client ID' }),
      input({ name: 'clientSecret', label: 'Google client secret', kind: 'password' })];
  const act = (label, fn) => h('button', { type: 'button', onclick: () => fn().catch(fail) }, label);
  openModal('Settings', [
    h('h2', {}, 'Sync'), ...sync, h('hr'), h('h2', {}, 'Where data is stored'),
    h('p', { class: 'hint' }, S.dataDir),
    h('div', { class: 'bar' }, act('Change folder…', async () => {
      const dir = await window.api.changeFolder();
      if (dir) { await refresh(); openSettings(); toast('Data is now stored in ' + dir); }
    })),
    h('hr'), h('h2', {}, 'Backup'),
    h('p', { class: 'hint' }, 'A copy is saved on this laptop each day. Save one to a pen drive now and then too.'),
    h('div', { class: 'bar' },
      act('Save backup…', async () => { const p = await window.api.backup(); if (p) toast('Backup saved'); }),
      act('Restore from backup…', async () => {
        const n = await window.api.restore();
        if (n != null) { await refresh(); toast(`${n} missing entries brought back`); }
      }))
  ], 'Sign in with Google', S.account ? null : async form => {
    const get = n => form.elements.namedItem(n).value.trim();
    toast('Finish signing in in your browser.');
    await window.api.signIn({ config: get('config'), clientId: get('clientId'), clientSecret: get('clientSecret') });
    const after = await window.api.state();
    if (after.status.state === 'error') toast(after.status.message);
  });
}

// ---------- views ----------
const tile = (label, value) => h('div', { class: 'card tile' }, h('small', {}, label), h('b', {}, value));

function tiles(s, dated) {
  return h('div', { class: 'tiles' },
    tile('Money in', money(s.received)),
    tile('Money out', money(s.spent)),
    tile(s.profit < 0 ? 'Cash loss' : 'Cash profit', money(Math.abs(s.profit))),
    !dated && tile('Unsold kit value', money(s.stockValue)),
    !dated && tile(s.profitWithStock < 0 ? 'Loss counting unsold kits' : 'Profit counting unsold kits', money(Math.abs(s.profitWithStock))));
}

// Horizontal bars. Each row is [label, out] or [label, out, in].
function chart(title, rows, paired) {
  const max = Math.max(1, ...rows.flatMap(r => r.slice(1)));
  const bar = (v, cls, name) => h('div', { class: 'fill ' + cls, width: (v / max * 100) + '%', title: `${name}: ${money(v)}` });
  return h('div', { class: 'card' }, h('h2', {}, title),
    paired && h('div', { class: 'legend' }, ['in', 'out'].map(k => h('span', {}, h('i', { class: 'fill ' + (k === 'in' ? 'in' : '') }), k === 'in' ? 'Money in' : 'Money out'))),
    rows.length ? rows.map(([label, out, inn]) => h('div', { class: 'row' },
      h('span', { title: label }, label),
      h('div', { class: 'track' }, paired && bar(inn, 'in', 'Money in'), bar(out, '', 'Money out')),
      h('span', {}, paired ? [money(inn), h('br'), money(out)] : money(out))))
      : h('p', { class: 'empty' }, 'Nothing added yet.'));
}

function activityRows(s) {
  const out = new Map(Calc.groupBy(s.expenses, 'activity'));
  const inn = new Map(Calc.groupBy(s.income, 'activity'));
  return [...new Set([...out.keys(), ...inn.keys()])].map(k => [k, out.get(k) || 0, inn.get(k) || 0]);
}

const table = (heads, rows) => h('table', {},
  h('thead', {}, h('tr', {}, heads.map(([t, cls]) => h('th', { class: cls || '' }, t)))),
  h('tbody', {}, rows));

async function exportExcel(eventIds, name, from = '', to = '') {
  try {
    const path = await window.api.export({ filter: { eventIds, from, to }, name });
    if (path) toast('Saved to ' + path);
  } catch (e) {
    toast('Could not save. Close the file if it is open in Excel, then try again.');
  }
}

function overview() {
  const list = events().filter(e => ui.kind === 'All' || e.data.kind === ui.kind);
  const ids = list.map(e => e.id);
  const dated = !!(ui.from || ui.to);
  const s = Calc.stats(S.records, ids, ui.from, ui.to);
  const date = key => h('input', { type: 'date', value: ui[key], onchange: e => { ui[key] = e.target.value; render(); } });
  const bar = h('div', { class: 'bar' },
    ['All', ...new Set(events().map(e => e.data.kind))].map(k => h('button', { class: 'chip' + (ui.kind === k ? ' on' : ''), onclick: () => { ui.kind = k; render(); } }, k)),
    'From', date('from'), 'to', date('to'),
    dated && h('button', { onclick: () => { ui.from = ui.to = ''; render(); } }, 'Clear dates'),
    h('button', { class: 'push', onclick: () => exportExcel(ids, `Overview ${ui.kind} ${today()}`, ui.from, ui.to) }, 'Export to Excel'));
  if (!events().length) {
    return [h('div', { class: 'card' }, h('h2', {}, 'Start by adding a stall or camp'),
      h('p', {}, 'Each one gets its own tab with expenses, income and kits.'),
      h('button', { class: 'primary', onclick: () => editEvent() }, '+ New stall or camp'))];
  }
  const rows = list.map(e => ({ e, s: Calc.stats(S.records, [e.id], ui.from, ui.to) }));
  return [bar, tiles(s, dated),
    h('div', { class: 'cards' },
      chart('By event', rows.map(x => [x.e.data.name, x.s.spent, x.s.received]), true),
      chart('Spending by category', Calc.groupBy(s.expenses, 'category'))),
    h('div', { class: 'card' }, h('h2', {}, 'Events compared'), table(
      [['Event'], ['Type'], ['Money in', 'num'], ['Money out', 'num'], ['Cash profit', 'num']],
      rows.map(x => h('tr', {}, h('td', {}, x.e.data.name), h('td', {}, x.e.data.kind),
        [x.s.received, x.s.spent, x.s.profit].map(v => h('td', { class: 'num' }, money(v)))))))];
}

function listView(type, event) {
  const section = SECTIONS[type];
  const fields = customFields(event.id, type);
  const all = S.records.filter(r => r.type === type && r.eventId === event.id)
    .sort((a, b) => (b.data.date || '').localeCompare(a.data.date || '') || b.updatedAt - a.updatedAt);
  const columns = [...section.columns, ...fields.map(f => [f.data.label, r => {
    const v = (r.data.custom || {})[f.id];
    return f.data.kind === 'date' ? niceDate(v) : v;
  }]), ...(type === 'kit' ? [] : [['Notes', r => r.data.notes]])];
  const holder = h('div', { class: 'card' });
  const draw = () => {
    const q = ui.search.toLowerCase();
    const shown = all.filter(r => !q || columns.some(c => String(c[1](r) ?? '').toLowerCase().includes(q)));
    holder.replaceChildren(shown.length
      ? table([...columns.map(c => [c[0], c[2]]), ['']], shown.map(r => h('tr', {},
        columns.map(c => h('td', { class: c[2] || '' }, String(c[1](r) ?? ''))),
        h('td', { class: 'num' },
          h('button', { class: 'small', onclick: () => editEntry(type, event.id, r) }, 'Edit'), ' ',
          h('button', { class: 'small danger', onclick: () => confirmBox('Delete this entry?', 'It will be removed from both laptops after they sync.', () => window.api.remove(r.id)) }, 'Delete')))))
      : h('p', { class: 'empty' }, all.length ? 'Nothing matches your search.' : `No ${section.tab} yet. Press "+ Add ${section.one}".`));
  };
  draw();
  return [h('div', { class: 'bar' },
    h('button', { class: 'primary', onclick: () => editEntry(type, event.id) }, `+ Add ${section.one}`),
    h('button', { onclick: () => editFields(event.id, type) }, 'Your own fields'),
    h('input', { id: 'search', class: 'push', placeholder: 'Search', value: ui.search, oninput: e => { ui.search = e.target.value; draw(); } })),
    holder,
    type === 'kit' && h('p', { class: 'hint' }, 'To record a sale, add it in Income and pick the kit; "Sold" updates by itself. Money spent on parts goes in Expenses.')];
}

function eventView(event) {
  const s = Calc.stats(S.records, [event.id]);
  const bar = h('div', { class: 'bar' },
    [['dashboard', 'Dashboard'], ['expense', 'Expenses'], ['income', 'Income'], ['kit', 'Kits']].map(([k, t]) =>
      h('button', { class: 'chip' + (ui.section === k ? ' on' : ''), onclick: () => { ui.section = k; ui.search = ''; render(); } }, t)),
    h('button', { class: 'push', onclick: () => exportExcel([event.id], event.data.name) }, 'Export to Excel'),
    h('button', { onclick: () => editEvent(event) }, 'Rename'),
    h('button', { class: 'danger', onclick: () => confirmBox(`Delete "${event.data.name}"?`, 'All its expenses, income and kits will be deleted on both laptops.', async () => { await window.api.remove(event.id); ui.tab = 'overview'; }) }, 'Delete'));
  if (ui.section !== 'dashboard') return [bar, ...listView(ui.section, event)];
  return [bar, tiles(s),
    h('div', { class: 'cards' },
      chart('By activity', activityRows(s), true),
      chart('Spending by category', Calc.groupBy(s.expenses, 'category')))];
}

function renderStatus() {
  const { state } = S.status;
  $('#status').textContent = { off: 'Saved on this laptop (sync not set up)', syncing: 'Syncing…', synced: 'Synced', offline: 'Offline, saved on this laptop', error: 'Sync problem, see Settings' }[state];
}

function render() {
  const event = events().find(e => e.id === ui.tab);
  if (!event) ui.tab = 'overview';
  const tab = (id, label) => h('button', { class: ui.tab === id ? 'on' : '', onclick: () => { ui.tab = id; ui.section = 'dashboard'; ui.search = ''; render(); } }, label);
  $('#tabs').replaceChildren(tab('overview', 'Overview'), ...events().map(e => tab(e.id, e.data.name)), h('button', { onclick: () => editEvent() }, '+ New'));
  const focused = document.activeElement && document.activeElement.id === 'search';
  $('#view').replaceChildren(...(event ? eventView(event) : overview()).filter(Boolean));
  if (focused && $('#search')) $('#search').focus();
  renderStatus();
}

$('#settings').addEventListener('click', openSettings);
window.api.onChanged(refresh);
window.api.onStatus(status => { S.status = status; renderStatus(); });
refresh().then(() => { if (S.loadError) toast(S.loadError); });
