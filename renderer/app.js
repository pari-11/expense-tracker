const $ = sel => document.querySelector(sel);
let S = { records: [], status: { state: 'off' }, account: null };
const ui = { tab: 'overview', section: 'dashboard', from: '', to: '', search: '', drafts: {}, draftAt: {}, sort: localStorage.getItem('sort') || '', view: localStorage.getItem('view') || '' };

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
// Classes is a tab of its own, always there; the others are the stalls and camps the family adds.
const CLASSES = { id: 'classes', type: 'event', data: { name: 'Classes', kind: 'Classes', created: 0 } };
// Kits is also always there. It shows every stall's entries labelled "Kits", and holds the sales and
// costs that happened at no stall, such as online orders.
const KITS = { id: 'kits', type: 'event', data: { name: 'Kits', kind: 'Kits', created: 0 } };
const KIT_WORDS = { income: { tab: 'sales', one: 'sale' }, buyer: { tab: 'buyers', one: 'buyer' }, expense: { tab: 'costs', one: 'cost' } };
const words = (eventId, type) => ({ ...SECTIONS[type], ...(eventId === KITS.id ? KIT_WORDS[type] : {}) });
const isKit = r => labelsIn(r).some(l => l.toLowerCase() === 'kits');
// The entries one list shows. An entry stays where it was made; Kits only shows it as well.
const entriesOf = (eventId, type) => [...S.records.filter(r => r.type === type &&
  (r.eventId === eventId || (eventId === KITS.id && (type === 'buyer' || isKit(r))))), ...(type === 'buyer' ? unnamedSales(eventId) : [])];
// The order things were dragged into is kept in a list of its own, so that moving one thing does not
// mark the others as edited. Where there is no list yet, the number an older version put on each is used.
const listId = (eventId, section) => builtinId(eventId, section, '_rows');
const placedIn = (eventId, section) => {
  const list = S.records.find(r => r.id === listId(eventId, section));
  return list ? new Map(list.data.ids.map((id, i) => [id, i])) : null;
};
const putList = (eventId, section, ids) => window.api.put({ id: listId(eventId, section), type: 'field', eventId, data: { section, builtin: '_rows', ids } });
// A stall's place is where its tab was dragged to; new ones go last.
const stalls = () => {
  const placed = placedIn('shared', 'stalls');
  const rank = e => placed ? placed.get(e.id) ?? placed.size : e.data.order ?? e.data.created ?? 0;
  return S.records.filter(r => r.type === 'event').sort((a, b) => rank(a) - rank(b) || (a.data.created || 0) - (b.data.created || 0));
};
const events = () => [CLASSES, KITS, ...stalls()];
const sectionsFor = eventId => eventId === KITS.id ? ['income', 'buyer', 'expense']
  : ['expense', 'topay', 'income', eventId === CLASSES.id ? 'student' : 'buyer'];
// Fields added in "Your fields". One "added to all tabs" is kept under 'shared' and shows everywhere.
const customFields = (eventId, section) => S.records
  .filter(r => r.type === 'field' && !r.data.builtin && (r.eventId === 'shared' || (r.eventId === eventId && r.data.section === section)))
  .sort((a, b) => a.data.created - b.data.created);
// What "Your fields" changed about a built-in field. The id is fixed, so two laptops change the same record.
const builtinId = (eventId, section, name) => `builtin-${eventId}-${section}-${name}`;
const override = (eventId, section, name) => (S.records.find(r => r.id === builtinId(eventId, section, name)) || { data: {} }).data;
// Totals and sorting need these, so they can be renamed but not hidden.
const locked = sp => sp.required || ['date', 'amount', 'payAmount', 'child', 'parent'].includes(sp.name);
const headOf = sp => sp.head || sp.label.split(' (')[0];
const shape = (eventId, type, specs) => specs.flatMap(sp => {
  const o = override(eventId, type, sp.name);
  if ((o.hidden || sp.hidden) && !locked(sp)) return [];
  return [o.label ? { ...sp, label: o.label, head: o.label, renamed: true } : sp];
});
// Groups (one per entry: which kit, say) is built in, with one list of choices for every tab. The choices,
// and the field's name, are in one shared record. A choice typed only on a row, by import, counts too.
const GROUPS_ID = 'builtin-shared-groups';
const groups = () => (S.records.find(r => r.id === GROUPS_ID) || { data: {} }).data;
const groupNames = () => [...new Set([...(groups().options || []), ...S.records.map(r => r.data.group).filter(Boolean)])];
const groupSpec = () => ({ name: 'group', label: groups().name || 'Groups', head: groups().name || 'Groups', renamed: !!groups().name, kind: 'dropdown', options: groupNames() });
const putGroups = patch => window.api.put({ id: GROUPS_ID, type: 'field', eventId: 'shared', data: { ...groups(), builtin: '_groups', ...patch } });
// "View by" is for words and dates, not numbers. Labels and Groups have it unless it is switched off.
const canView = sp => sp.name !== 'quantity' && !['number', 'short', 'tel'].includes(sp.kind);
const viewOn = (eventId, type, sp) => canView(sp) && !!(sp.custom ? sp.viewBy : override(eventId, type, sp.name).viewBy ?? ['label', 'group'].includes(sp.name));
// A dropdown's names, and any a row holds that is not among them (an imported one, say).
const optionsOf = f => [...new Set([...(f.data.options || []), ...S.records.map(r => (r.data.custom || {})[f.id]).filter(Boolean)])];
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
// A click outside a popup closes it, as long as nothing in it has been changed.
const boxValues = form => [...form.elements].map(el => el.type === 'checkbox' ? el.checked : el.value).join('\n');
let untouched = ''; // what the open popup's boxes held when it opened
let pressedOutside = false; // so that dragging to select text and letting go outside does not close it
const isOutside = e => {
  const box = $('#modal').getBoundingClientRect();
  return e.target === $('#modal') && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom);
};
$('#modal').addEventListener('mousedown', e => { pressedOutside = isOutside(e); });
$('#modal').addEventListener('click', e => {
  if (pressedOutside && isOutside(e) && boxValues($('#modal').querySelector('form')) === untouched) $('#modal').close();
});
// "keep" marks a popup whose typing is saved, not lost, when the app is closed.
function openModal(title, body, submitText, onSubmit, keep = false) {
  const modal = $('#modal');
  const error = h('div', { class: 'error' });
  let busy = false;
  const submit = async () => {
    if (busy) return false;
    busy = true;
    const button = form.querySelector('.actions .primary');
    button.disabled = true;
    try {
      await onSubmit(form);
      if (form.isConnected) modal.close();
      await refresh();
      return true;
    } catch (err) {
      error.textContent = err.message.replace(/^Error invoking remote method '\w+': (Error: )?/, '');
      return false;
    } finally {
      busy = false;
      button.disabled = false;
    }
  };
  const form = h('form', { onsubmit: e => { e.preventDefault(); submit(); } }, h('button', { type: 'button', class: 'close', 'aria-label': 'Close', title: 'Close', onclick: () => modal.close() }, '×'),
    h('h2', {}, title), body, error,
    h('div', { class: 'actions' },
      h('button', { type: 'button', onclick: () => modal.close() }, onSubmit ? 'Cancel' : 'Close'),
      onSubmit && h('button', { class: 'primary' }, submitText)));
  form.save = keep ? submit : null;
  modal.replaceChildren(form);
  if (!modal.open) modal.showModal();
  untouched = boxValues(form);
  // Start typing in the first field, not on the close button.
  const first = form.querySelector('input, select, textarea');
  if (first) first.focus();
}

const confirmBox = (title, text, action) => openModal(title, h('p', {}, text), 'Delete', action);

// The labels on an entry. Older entries have a single data.label, a category or an activity: all labels now.
const labelsIn = r => [...new Set([...(r.data.labels || [r.data.label, r.data.category]),
  r.data.activity].filter(Boolean).map(l => l === 'Kit sale' ? 'Kits' : l))];

// Labels are the same on every tab. A label's colour is kept in a record of type "label"; the latest one wins.
const PLAIN = '#eef2fa';
const labelRecord = label => S.records.filter(r => r.type === 'label' && r.data.label === label)
  .sort((a, b) => b.updatedAt - a.updatedAt)[0];
const colorOf = label => (labelRecord(label) || { data: {} }).data.color;
// Where a label was dragged to in "Edit labels". Ones never moved come after, A to Z.
const orderOf = label => {
  const placed = placedIn('shared', 'labels');
  return (placed ? placed.get(label) : (labelRecord(label) || { data: {} }).data.order) ?? Infinity;
};

function paint(el, color) {
  if (!color) return el;
  const [red, green, blue] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  el.style.background = el.style.borderColor = color;
  el.style.color = red * 0.299 + green * 0.587 + blue * 0.114 > 150 ? '#1d2a44' : '#fff';
  return el;
}

// Held by its handle, a thing can be dragged to another place among its neighbours. The arrow keys do
// the same. "done" gets the box they are in; each thing says what it is through item.key().
let dragged = null;
const grip = what => h('button', { type: 'button', class: 'handle', 'aria-label': `Move ${what}`, title: 'Hold and drag to move' }, '\u283F');
const orderIn = parent => [...parent.children].filter(x => x.key).map(x => x.key());
function movable(item, handle, key, done, across) {
  item.key = key;
  const end = () => { item.draggable = false; };
  handle.addEventListener('pointerdown', () => { item.draggable = true; });
  handle.addEventListener('pointerup', end);
  handle.addEventListener('keydown', e => {
    const next = e.key === 'ArrowUp' ? item.previousElementSibling : e.key === 'ArrowDown' ? item.nextElementSibling : null;
    if (!next || !next.key) return;
    e.preventDefault();
    if (e.key === 'ArrowUp') next.before(item); else next.after(item);
    handle.focus();
    done(item.parentElement);
  });
  item.addEventListener('dragstart', e => {
    if (e.target !== item) return;
    dragged = item;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', '');
  });
  item.addEventListener('dragover', e => {
    if (!dragged || dragged.parentElement !== item.parentElement) return;
    e.preventDefault();
    if (dragged === item) return;
    const { top, left, height, width } = item.getBoundingClientRect();
    if (across ? e.clientX < left + width / 2 : e.clientY < top + height / 2) item.before(dragged); else item.after(dragged);
  });
  item.addEventListener('drop', e => e.preventDefault());
  item.addEventListener('dragend', e => {
    if (e.target !== item) return;
    end();
    dragged = null;
    done(item.parentElement);
  });
  return item;
}

// The labels made in "Edit labels", each a button: tap to put it on the entry, tap again to take it off.
// A table row shows only the ones the entry has, until "+" is pressed.
function labelBox(spec, value) {
  const store = h('input', { type: 'hidden', name: spec.name });
  store.value = value || '[]';
  const chips = h('span', { class: 'picker' });
  const more = h('button', { type: 'button', class: 'more', 'aria-label': 'Choose labels', title: 'Choose labels' }, '+');
  const draw = () => {
    const list = JSON.parse(store.value);
    chips.replaceChildren(...spec.options.map(label => {
      const on = list.includes(label);
      const chip = h('button', { type: 'button', class: on ? 'choice on' : 'choice', 'aria-label': label, 'aria-pressed': String(on), onclick: () => {
        store.value = JSON.stringify(on ? list.filter(x => x !== label) : [...list, label]);
        draw();
        store.dispatchEvent(new Event('input'));
      } }, label);
      const color = colorOf(label);
      if (on) return paint(chip, color);
      if (color && color !== PLAIN) chip.style.borderColor = color;
      return chip;
    }));
  };
  more.addEventListener('click', () => { more.textContent = chips.classList.toggle('open') ? 'Done' : '+'; });
  store.redraw = draw;
  draw();
  const none = !spec.options.length && h('span', { class: 'hint' }, 'No labels yet. Make them in "Edit labels".');
  return h('div', { class: 'field' }, h('span', { class: 'caption' }, spec.label), chips, spec.options.length > 0 && more, none, store);
}

function input(spec, value) {
  if (spec.kind === 'labels') return labelBox(spec, value);
  const attrs = { name: spec.name, required: spec.required };
  let el;
  if (spec.kind === 'select') {
    el = h('select', attrs, spec.options.map(([v, t]) => h('option', { value: v }, t)));
  } else if (spec.kind === 'dropdown') {
    const names = [...new Set(['', ...(spec.options || []), value || ''])];
    el = h('select', { ...attrs, class: 'pretty' }, names.map(v => h('option', { value: v }, v || '—')));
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
// "Kits" and "Class fee" say what sort of income it is, so they are labels, not sources.
const GENERIC = ['Kit sale', 'Class fee'];
const sources = eventId => [...new Set([
  ...S.records.filter(r => r.type === 'income' && r.data.source && !GENERIC.includes(r.data.source)).map(r => r.data.source)
])];
const isPerson = type => type === 'buyer' || type === 'student';
// A kit sale with no buyer noted still has a row under buyers, to be filled in. The row is not saved:
// its id is "sale-" and the sale's own, and the sale counts as its payment.
const saleOf = id => id.startsWith('sale-') && S.records.find(r => r.id === id.slice(5));
const paymentsOf = id => saleOf(id) ? [saleOf(id)] : S.records.filter(r => r.type === 'income' && r.data.personId === id);
const unnamedSales = eventId => S.records.filter(r => r.type === 'income' && (eventId === KITS.id || r.eventId === eventId) && isKit(r) &&
  !r.data.noBuyer && !S.records.some(p => p.id === r.data.personId)).map(sale => ({
  id: 'sale-' + sale.id, type: 'buyer', eventId: sale.eventId, sale, updatedAt: sale.updatedAt,
  data: { child: sale.data.payer || '', parent: '', phone: '', age: '', notes: '', labels: labelsIn(sale), custom: {}, group: sale.data.group,
    added: sale.data.added || sale.updatedAt, order: sale.data.buyerOrder, kitsOrder: sale.data.buyerKitsOrder }
}));
const paid = id => paymentsOf(id).reduce((sum, r) => sum + Calc.num(r.data.amount), 0);
const personName = p => p ? p.data.child || p.data.parent : '';
// The customer with this child's or parent's name, looking in the list that fits the payment first.
const findPerson = (eventId, name, labels) => {
  const wanted = name.toLowerCase();
  const people = S.records.filter(r => isPerson(r.type) && r.eventId === eventId &&
    [r.data.child, r.data.parent].some(n => (n || '').toLowerCase() === wanted));
  return people.find(r => labels.includes(SECTIONS[r.type].what)) || people[0];
};
// Connects an income entry to the customer named in "Who paid". A new name on a kit sale or class fee
// is added to that list, so it does not have to be typed twice.
async function linkPayer(eventId, next) {
  const name = next.payer || '';
  delete next.payer;
  const current = S.records.find(r => r.id === next.personId);
  if (current && name === personName(current)) return;
  let person = name && findPerson(eventId, name, next.labels);
  // "noBuyer" is a payment whose person was deleted: the name stays, without making them again.
  const type = next.noBuyer ? null : next.labels.includes('Kits') ? 'buyer' : next.labels.includes('Class fee') ? 'student' : null;
  if (name && !person && type) {
    const data = { child: name, parent: '', phone: '', age: '', notes: '', labels: [], custom: {}, group: next.group, added: Date.now() };
    person = { id: await window.api.put({ type, eventId, data }), type, data };
  }
  next.personId = person ? person.id : '';
  next.fromPerson = !!person && !ownPayment(person.id);
  if (person) next.labels = paymentLabels(person.type, labelsIn(person), next.labels);
  else next.payer = name; // neither a sale nor a class: just keep the name
}
const personSpecs = eventId => [
  { name: 'child', label: "Child's name" },
  { name: 'parent', label: "Parent's name (child's or parent's name is needed)" },
  { name: 'phone', label: 'Phone number', kind: 'tel' },
  { name: 'age', label: "Child's age", kind: 'number' },
  labelSpec(),
  { name: 'notes', label: 'Notes', kind: 'area' }
];
const personColumns = [["Child's name", r => r.data.child], ["Parent's name", r => r.data.parent], ['Phone', r => r.data.phone], ['Age', r => r.data.age, 'num']];
// A payment is labelled with its sort, then the person's labels and any added under Income.
const paymentLabels = (type, personLabels, current) => [...new Set([SECTIONS[type].what, ...personLabels, ...current])];
const cell = (column, r) => {
  const value = column[1](r) ?? '';
  return h('td', { class: column[2] || '' }, column[2] === 'tag' ? value.map(l => paint(h('span', { class: 'tag' }, l), colorOf(l))) : String(value));
};
const paidColumn = ['Paid', r => money(paid(r.id)), 'num'];
const labelled = () => S.records.filter(r => (r.type in SECTIONS || r.type === 'label') && labelsIn(r).length);
const labelsOf = () => [...new Set(labelled().flatMap(labelsIn))].sort((a, b) => (orderOf(a) - orderOf(b)) || a.localeCompare(b));
const labelSpec = () => ({ name: 'label', label: 'Labels', head: 'Labels', kind: 'labels', options: labelsOf() });

const SECTIONS = {
  expense: {
    tab: 'expenses', one: 'expense',
    specs: eventId => [
      { name: 'date', label: 'Date', kind: 'date' },
      { name: 'item', label: 'Item', required: true },
      { name: 'quantity', label: 'Quantity (a number, or - if it does not apply)', head: 'Quantity', kind: 'short' },
      { name: 'rate', label: 'Rate (₹ for one)', head: 'Rate', kind: 'number' },
      { name: 'amount', label: 'Amount (₹). Type it, or leave it to be worked out from quantity × rate', head: 'Amount', kind: 'number' },
      { name: 'paidBy', label: 'Paid by' },
      labelSpec(),
      { name: 'notes', label: 'Notes', kind: 'area' }
    ],
    columns: [['Date', r => niceDate(r.data.date)], ['Item', r => r.data.item], ['Paid by', r => r.data.paidBy], ['Amount', r => money(Calc.num(r.data.amount)), 'num']]
  },
  // Money still to be paid to vendors. Ticking one as paid records it under Expenses.
  topay: {
    tab: 'payments to make', one: 'payment',
    specs: () => [
      { name: 'payee', label: 'Pay to', required: true },
      { name: 'what', label: 'For what', head: 'For what', kind: 'text' },
      { name: 'amount', label: 'Amount (₹)', head: 'Amount', kind: 'number', required: true },
      { name: 'due', label: 'Pay by', kind: 'date' },
      labelSpec()
    ]
  },
  income: {
    tab: 'income', one: 'income',
    specs: eventId => [
      { name: 'date', label: 'Date', kind: 'date' },
      { name: 'source', label: 'Source (what the money was for, e.g. a kit, a class or a registration fee)', head: 'Source', required: true, suggest: sources(eventId) },
      { name: 'payer', label: "Who paid (child's or parent's name)", head: 'Who paid', kind: 'text' },
      { name: 'quantity', label: 'Quantity (kits, or number of children)', head: 'Quantity', kind: 'number' },
      { name: 'amount', label: 'Total amount (₹)', head: 'Amount', kind: 'number', required: true },
      labelSpec(),
      { name: 'notes', label: 'Notes', kind: 'area' }
    ],
    columns: [['Date', r => niceDate(r.data.date)], ['Source', r => r.data.source], ['Who paid', r => personName(S.records.find(p => p.id === r.data.personId)) || r.data.payer], ['Qty', r => r.data.quantity, 'num'], ['Amount', r => money(Calc.num(r.data.amount)), 'num']]
  },
  buyer: {
    tab: 'kit buyers', one: 'kit buyer', what: 'Kits',
    specs: personSpecs,
    columns: [...personColumns, paidColumn]
  },
  student: {
    tab: 'class students', one: 'class student', what: 'Class fee',
    specs: personSpecs,
    columns: [...personColumns, paidColumn]
  }
};

// The amount typed on a person's form is kept as their income entry.
const ownPayment = id => saleOf(id) || S.records.find(r => r.type === 'income' && r.data.fromPerson && r.data.personId === id);
const paymentSpecs = (type, eventId) => {
  return [
    type === 'buyer' ? { name: 'payQty', label: 'How many kits', head: 'How many', kind: 'number' }
      : { name: 'payQty', label: 'Number of children (for a group)', head: 'Children', kind: 'number' },
    type === 'buyer' ? { name: 'payFor', label: 'Kit (e.g. Robot car Kit)', head: 'Kit', kind: 'text', suggest: sources(eventId) }
      : { name: 'payFor', label: 'Class (e.g. Personal robotics class)', head: 'Class', kind: 'text', suggest: sources(eventId) },
    { name: 'payAmount', label: type === 'buyer' ? 'Amount paying (₹). Leave empty to use price × quantity' : 'Amount paying (₹)', head: 'Amount paying', kind: 'number' }
  ];
};
// What the boxes for an entry start with.
const entryValues = data => {
  const pay = ((data.id && ownPayment(data.id)) || { data: {} }).data;
  return name => name === 'label' ? JSON.stringify(labelsIn({ data })) : name.startsWith('c_') ? (data.custom || {})[name.slice(2)]
    : name === 'payQty' ? pay.quantity : name === 'payAmount' ? pay.amount : name === 'payFor' ? pay.source ?? data.payFor
    : name === 'payer' ? personName(S.records.find(p => p.id === data.personId)) || data.payer : data[name];
};
function readPayment(get) {
  const quantity = get('payQty') === '' ? '' : Number(get('payQty'));
  const amount = get('payAmount') === '' ? '' : Number(get('payAmount'));
  const what = get('payFor');
  if (what && amount === '') throw new Error('Enter the amount paying (0 if it was free).');
  return { quantity, amount, what };
}
async function savePayment(type, eventId, personId, personLabels, { quantity, amount, what }, group) {
  const old = ownPayment(personId);
  if (amount === '') {
    if (old) await window.api.remove(old.id);
    return;
  }
  const data = old ? old.data : { date: today(), notes: '', added: Date.now() };
  const { label, category, activity, ...rest } = data;
  const labels = paymentLabels(type, personLabels, labelsIn({ data }));
  const source = what || (GENERIC.includes(data.source) ? '' : data.source) || (type === 'buyer' ? 'Kit' : 'Class');
  await window.api.put({ id: old && old.id, type: 'income', eventId, data: { ...rest, source, personId, fromPerson: true, quantity, amount, labels, group: group || rest.group || '' } });
}

// An expense's amount is quantity × rate, unless the amount was typed: a typed amount is never changed.
// Typing BOTH quantity and rate after that replaces it. With a typed amount and only a rate, the
// quantity is estimated instead. A blank or "-" quantity counts as 1.
const times = (quantity, rate) => Math.round((quantity === '' || quantity === '-' ? 1 : Number(quantity)) * Number(rate) * 100) / 100;
const estimate = (amount, rate) => Math.round(Number(amount) / Number(rate) * 100) / 100;

// Fills in the other box while typing. The two hidden flags remember which figure was worked out.
function autoAmount({ quantity, rate, amount, amountAuto, qtyAuto }, changed = () => {}) {
  const since = new Set(); // which of quantity and rate have been typed since the amount was
  const work = typed => {
    if (typed === quantity) qtyAuto.value = '';
    if (typed === amount) {
      since.clear();
      amountAuto.value = amount.value === '' ? '1' : '';
    } else {
      since.add(typed);
      if (since.size === 2 && quantity.value !== '' && Number(rate.value) > 0) amountAuto.value = '1';
    }
    const fixed = amount.value !== '' && amountAuto.value !== '1';
    if (Number(rate.value) > 0) {
      if (!fixed) {
        if (qtyAuto.value === '1') quantity.value = qtyAuto.value = '';
        if (Number.isFinite(times(quantity.value.trim(), rate.value))) {
          amount.value = times(quantity.value.trim(), rate.value);
          amountAuto.value = '1';
        }
      } else if (quantity.value === '' || qtyAuto.value === '1') {
        quantity.value = estimate(amount.value, rate.value);
        qtyAuto.value = '1';
      }
    }
    changed();
  };
  for (const box of [quantity, rate, amount]) box.addEventListener('input', () => work(box));
}

// Saves a new entry, or changes to rec. get(name) reads a box, from the popup or from a table row.
async function saveEntry(type, eventId, rec, get) {
  const specs = SECTIONS[type].specs(eventId);
  const data = rec ? rec.data : { date: today() };
  const next = { ...data, custom: { ...data.custom } };
  for (const sp of specs) {
    if (sp.kind === 'labels') continue;
    const v = get(sp.name);
    if (sp.required && v === '') throw new Error(`Fill in ${sp.label}.`);
    next[sp.name] = sp.kind === 'number' && v !== '' ? Number(v) : v;
  }
  if (type === 'expense') {
    const q = next.quantity;
    if (q !== '' && q !== '-' && !Number.isFinite(Number(q))) throw new Error('Quantity should be a number, or - if it does not apply.');
    next.amountAuto = get('amountAuto') === '1';
    next.qtyAuto = get('qtyAuto') === '1';
    if (Number(next.rate) > 0) {
      if (next.amountAuto || next.amount === '') {
        next.amount = times(q, next.rate);
        next.amountAuto = true;
      } else if (q === '' || next.qtyAuto) {
        next.quantity = String(estimate(next.amount, next.rate));
        next.qtyAuto = true;
      }
    }
    if (next.amount === '') throw new Error('Enter the amount, or a rate.');
  }
  if (next.noBuyer && next.payer !== data.payer) delete next.noBuyer; // another name was typed
  next.added = rec ? added(rec) : Date.now();
  next.group = get('group');
  next.labels = JSON.parse(get('label') || '[]');
  delete next.label;
  delete next.category;
  delete next.activity;
  if (isPerson(type) && !next.child && !next.parent) throw new Error("Enter the child's name or the parent's name.");
  // A row shown in Kits can be a stall's, with fields of both.
  const fields = [...customFields(eventId, type), ...(rec && eventId !== KITS.id ? customFields(KITS.id, type).filter(f => get('c_' + f.id) !== '') : [])];
  for (const f of fields) next.custom[f.id] = get('c_' + f.id);
  if (type === 'income') await linkPayer(eventId, next);
  const payment = isPerson(type) && readPayment(get); // checked before anything is saved
  const sale = rec && rec.sale;
  if (sale) { delete next.order; delete next.kitsOrder; }
  const id = await window.api.put({ id: rec && !sale ? rec.id : undefined, type, eventId, data: next });
  if (sale) {
    const { payer, ...kept } = sale.data;
    await window.api.put({ id: sale.id, type: 'income', eventId, data: { ...kept, personId: id, fromPerson: true } });
    for (const list of S.records.filter(r => r.data.builtin === '_rows' && r.data.ids.includes(rec.id))) {
      await window.api.put({ ...list, data: { ...list.data, ids: list.data.ids.map(x => x === rec.id ? id : x) } });
    }
    S = await window.api.state();
  }
  // Emptying the amount on such a row leaves the sale as it is; it is deleted under Income or Sales.
  if (payment && !(sale && payment.amount === '')) await savePayment(type, eventId, id, next.labels, payment, next.group);
}

const customSpecs = (eventId, type) => customFields(eventId, type).map(f => ({ name: 'c_' + f.id, label: f.data.label, head: f.data.label, hidden: f.data.hidden,
  kind: f.data.kind, custom: true, viewBy: f.data.viewBy, options: f.data.kind === 'dropdown' ? optionsOf(f) : undefined }));

// A list's fields in the order its columns have.
function fieldList(eventId, type) {
  const own = SECTIONS[type].specs(eventId);
  const last = sp => sp.name === 'label' || sp.name === 'notes';
  const list = [...own.filter(sp => !last(sp)), ...customSpecs(eventId, type), ...(isPerson(type) ? paymentSpecs(type, eventId) : []), ...own.filter(last)];
  const labelAt = list.findIndex(sp => sp.name === 'label');
  if (labelAt >= 0) list.splice(2, 0, ...list.splice(labelAt, 1));
  list.splice(list.findIndex(sp => sp.name === 'label') + 1, 0, groupSpec());
  return list;
}

function editEntry(type, eventId, preset) {
  const start = entryValues({ date: today(), ...preset });
  const body = shape(eventId, type, fieldList(eventId, type)).map(sp => input(sp, start(sp.name)));
  // The amount is worked out from quantity and rate, so those two are there even when hidden.
  const flags = type === 'expense' ? ['amountAuto', 'qtyAuto', ...['quantity', 'rate'].filter(name => override(eventId, type, name).hidden)]
    .map(name => h('input', { type: 'hidden', name })) : [];
  openModal(`Add ${words(eventId, type).one}`, [...body, ...flags], 'Save', form =>
    saveEntry(type, eventId, null, name => (form.elements.namedItem(name) || { value: '' }).value.trim()), true);
  const box = name => $('#modal').querySelector(`[name="${name}"]`);
  if (type === 'expense') autoAmount({ quantity: box('quantity'), rate: box('rate'), amount: box('amount'), amountAuto: box('amountAuto'), qtyAuto: box('qtyAuto') });
}

const KINDS = [['text', 'Text'], ['number', 'Number'], ['date', 'Date'], ['dropdown', 'Dropdown']];
const kindName = kind => kind === 'dropdown' ? 'Dropdown' : kind === 'labels' ? 'Labels' : kind === 'date' ? 'Date'
  : kind === 'number' || kind === 'short' ? 'Number' : kind === 'tel' ? 'Phone' : 'Text';

// Every field of a list in one table, in the order of its columns, built-in and added alike. A name can be
// typed over; switches show or hide a field and give it a "View by" button; a dropdown's choices open
// under its row. As in "Edit labels", a change is saved as soon as it is made.
function editFields(eventId, type, focus) {
  const opened = ui.openChoices || (ui.openChoices = new Set()); // dropdowns whose choices are open
  const save = (job, next) => Promise.resolve().then(job).then(refresh)
    .then(() => editFields(eventId, type, typeof next === 'function' ? next() : next)).catch(fail);
  const enter = action => e => { if (e.key === 'Enter') { e.preventDefault(); action(e.target); } };
  // Every control has a key, so that after a redraw the keyboard is still where it was.
  const textBox = (key, value, label, onchange) => {
    const box = h('input', { 'data-key': key, 'aria-label': label, onkeydown: enter(el => el.blur()), onchange: () => onchange(box.value.trim(), box) });
    box.value = value;
    return box;
  };
  const toggle = (key, label, on, change) => {
    const box = h('input', { type: 'checkbox', class: 'switch', role: 'switch', 'data-key': key, 'aria-label': label, title: label, onchange: () => change(box.checked) });
    box.checked = on;
    return box;
  };
  // Asks once more before it takes anything away.
  const sure = (key, text, label, action) => {
    const button = h('button', { type: 'button', class: 'remove', 'data-key': key, 'aria-label': label, title: label, onclick: () => {
      if (button.dataset.armed) return action();
      button.dataset.armed = '1';
      button.textContent = 'Sure?';
      button.setAttribute('aria-label', `Press again to ${label.toLowerCase()}`);
    } }, text);
    return button;
  };
  const none = () => h('span', { class: 'muted' }, h('span', { 'aria-hidden': 'true' }, '\u2014'), h('span', { class: 'sr' }, 'Not available'));
  const renamed = (options, from, to) => [...new Set(options.map(x => x === from ? to : x).filter(Boolean))];

  const choicesPanel = (id, name, options, setOptions, rename, note) => {
    const key = 'new choice ' + id;
    const fresh = h('input', { name: key, 'data-key': key, placeholder: 'New choice', 'aria-label': `New choice in ${name}`, onkeydown: enter(() => add()) });
    const add = () => {
      const value = fresh.value.trim();
      if (!value) return fresh.focus();
      const same = options.find(x => x.toLowerCase() === value.toLowerCase());
      if (same) return toast(`"${same}" is already there.`);
      save(() => setOptions([...options, value]), key);
    };
    return h('div', { class: 'choices', id: 'choices-' + id, role: 'group', 'aria-label': `Choices in ${name}` },
      note && h('p', { class: 'hint' }, note),
      options.length
        ? h('ul', {}, options.map(option => h('li', {},
          textBox(`${id} choice ${option}`, option, `Choice ${option}`, (to, box) => { if (!to) box.value = option; else if (to !== option) save(() => rename(option, to)); }),
          sure(`${id} remove ${option}`, '\u00D7', `Remove ${option}`, () => save(() => rename(option, ''))))))
        : h('p', { class: 'hint' }, 'No choices yet.'),
      h('div', { class: 'add-choice' }, fresh, h('button', { type: 'button', onclick: add }, 'Add choice')));
  };

  const own = customFields(eventId, type);
  const rows = fieldList(eventId, type).flatMap(sp => {
    const f = sp.custom ? own.find(x => 'c_' + x.id === sp.name) : null;
    const isGroup = sp.name === 'group';
    const o = override(eventId, type, sp.name);
    const setBuiltin = patch => window.api.put({ id: builtinId(eventId, type, sp.name), type: 'field', eventId, data: { ...o, section: type, builtin: sp.name, ...patch } });
    const setOwn = patch => window.api.put({ id: f.id, type: 'field', eventId: f.eventId, data: { ...f.data, ...patch } });
    const set = f ? setOwn : setBuiltin;
    const original = isGroup ? 'Groups' : headOf(sp);
    const name = f ? f.data.label : isGroup ? groupSpec().label : (o.label || original);
    const rename = to => f ? setOwn({ label: to }) : isGroup ? putGroups({ name: to === original ? '' : to }) : setBuiltin({ label: to === original ? '' : to });
    const hidden = f ? f.data.hidden : o.hidden;
    const viewing = f ? !!f.data.viewBy : viewOn(eventId, type, sp);
    const options = isGroup ? groupNames() : sp.kind === 'dropdown' ? optionsOf(f) : null;
    const open = !!options && opened.has(sp.name);
    const where = isGroup ? 'Same on every tab' : f ? (f.eventId === 'shared' ? 'Added by you, all tabs' : 'Added by you, this tab only') : '';
    const type_ = options
      ? h('button', { type: 'button', class: 'choices-toggle', 'aria-expanded': String(open), 'aria-controls': 'choices-' + sp.name, 'data-key': sp.name + ' choices',
          onclick: () => { if (open) opened.delete(sp.name); else opened.add(sp.name); editFields(eventId, type, sp.name + ' choices'); } },
        `Dropdown, ${options.length} ${options.length === 1 ? 'choice' : 'choices'}`, h('span', { 'aria-hidden': 'true' }, open ? '\u25B4' : '\u25BE'))
      : h('span', { class: 'kind' }, kindName(sp.kind));
    const row = h('tr', {},
      h('td', { class: 'name' },
        textBox(sp.name + ' name', name, `Name of ${name}`, (to, box) => { if (!to) box.value = name; else if (to !== name) save(() => rename(to)); }),
        where && h('span', { class: 'where' }, where)),
      h('td', { class: 't' }, type_),
      h('td', { class: 'c' }, locked(sp) ? h('span', { class: 'muted' }, 'Always') : toggle(sp.name + ' show', `Show ${name}`, !hidden, on => save(() => set({ hidden: !on })))),
      h('td', { class: 'c' }, canView(sp) ? toggle(sp.name + ' view', `View by ${name}`, viewing, on => save(() => set({ viewBy: on }))) : none()),
      h('td', { class: 'a' }, f && sure(sp.name + ' delete', 'Delete', `Delete ${name}`, () => save(() => window.api.remove(f.id)))));
    if (!open) return [row];
    // Renaming a choice changes it on every row that has it; an empty name takes it off them.
    const renameChoice = isGroup
      ? async (from, to) => {
        for (const r of S.records.filter(r => r.data.group === from)) await window.api.put({ id: r.id, type: r.type, eventId: r.eventId, data: { ...r.data, group: to } });
        await putGroups({ options: renamed(groupNames(), from, to) });
      }
      : async (from, to) => {
        for (const r of S.records.filter(r => (r.data.custom || {})[f.id] === from)) {
          await window.api.put({ id: r.id, type: r.type, eventId: r.eventId, data: { ...r.data, custom: { ...r.data.custom, [f.id]: to } } });
        }
        await setOwn({ options: renamed(optionsOf(f), from, to) });
      };
    const setOptions = isGroup ? list => putGroups({ options: list }) : list => setOwn({ options: list });
    return [row, h('tr', { class: 'choices-row' }, h('td', { colspan: 5 },
      choicesPanel(sp.name, name, options, setOptions, renameChoice, isGroup ? 'These choices are the same on every tab.' : '')))];
  });

  const name = h('input', { name: 'label', 'data-key': 'new name', placeholder: 'For example, Vendor', onkeydown: enter(() => addField()) });
  const kind = h('select', { name: 'kind', 'data-key': 'new kind' }, KINDS.map(([v, t]) => h('option', { value: v }, t)));
  const everywhere = h('input', { type: 'checkbox', class: 'switch', role: 'switch', name: 'everywhere', 'data-key': 'new everywhere' });
  let adding = false;
  const addField = () => {
    if (adding) return;
    const label = name.value.trim();
    if (!label) return name.focus();
    if (/^groups?$/i.test(label) || label.toLowerCase() === groupSpec().label.toLowerCase()) return toast(`${groupSpec().label} is already built in. Find it in the table.`);
    if (own.some(f => f.data.label.toLowerCase() === label.toLowerCase())) return toast(`"${label}" is already there.`);
    let made = '';
    adding = true;
    save(async () => {
      const id = await window.api.put({ type: 'field', eventId: everywhere.checked ? 'shared' : eventId,
        data: { section: everywhere.checked ? 'all' : type, label, kind: kind.value, options: [], viewBy: false, created: Date.now() } });
      // A new dropdown opens at once, ready for its choices.
      if (kind.value === 'dropdown') { opened.add('c_' + id); made = 'new choice c_' + id; } else made = 'new name';
    }, () => made).finally(() => { adding = false; });
  };

  const chooser = h('div', { class: 'bar lists', role: 'group', 'aria-label': 'Which list' }, sectionsFor(eventId).map(t => {
    const text = words(eventId, t).tab;
    return h('button', { type: 'button', class: 'chip' + (t === type ? ' on' : ''), 'aria-pressed': String(t === type), 'data-key': 'list ' + t,
      onclick: () => editFields(eventId, t) }, text[0].toUpperCase() + text.slice(1));
  }));
  const modal = $('#modal');
  const before = modal.open && modal.querySelector('.fields');
  const scrolled = before ? before.scrollTop : 0;
  const key = focus || (before && document.activeElement.dataset.key);
  openModal('Your fields', [
    chooser,
    h('div', { class: 'fields' },
      h('p', { class: 'hint' }, 'Click a name to rename it. "View by" adds a button above the list that splits it into sections. Changes save by themselves.'),
      h('table', { class: 'field-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Field'), h('th', { class: 't' }, 'Type'), h('th', { class: 'c' }, 'Show'), h('th', { class: 'c' }, 'View by'),
          h('th', { class: 'a' }, h('span', { class: 'sr' }, 'Delete')))),
        h('tbody', {}, rows)),
      h('section', { class: 'add-field', 'aria-labelledby': 'add-field-title' }, h('h3', { id: 'add-field-title' }, 'Add a field'),
        h('div', { class: 'add-row' },
          h('label', { class: 'grow' }, 'Name', name),
          h('label', {}, 'Type', kind),
          h('label', { class: 'toggle' }, everywhere, 'All tabs'),
          h('button', { type: 'button', class: 'primary', onclick: addField }, 'Add field'))))
  ], '', null);
  // Nothing is picked until it is chosen, except the control that was in use before a redraw.
  modal.querySelector('.fields').scrollTop = scrolled;
  const at = key && [...modal.querySelectorAll('[data-key]')].find(el => el.dataset.key === key);
  if (at) at.focus({ preventScroll: true }); else modal.querySelector('.lists .on').focus();
  if (at && focus) at.scrollIntoView({ block: 'nearest' });
}

// Ready-made colours, so choosing one is a single click. The first is the usual pale blue.
const SWATCHES = [['Plain', PLAIN], ['Blue', '#1f4e9c'], ['Teal', '#12877a'], ['Green', '#1e7a4c'], ['Yellow', '#f2c94c'],
  ['Orange', '#d9822b'], ['Red', '#b3372b'], ['Pink', '#c2477f'], ['Purple', '#7a52a8']];

// A row of colour dots, then a rainbow one that opens the colour picker. Calls pick(colour) on a choice.
function swatches(current, pick) {
  const box = h('span', { class: 'swatches' });
  const select = dot => { for (const other of box.children) other.classList.toggle('on', other === dot); };
  const ready = SWATCHES.map(([name, color]) => {
    const dot = h('button', { type: 'button', class: 'swatch' + (color === current ? ' on' : ''), title: name, 'aria-label': name,
      onclick: () => { select(dot); pick(color); } });
    dot.style.background = color;
    return dot;
  });
  const picker = h('input', { type: 'color', 'aria-label': 'Custom colour' });
  picker.value = current;
  const custom = h('label', { class: 'swatch custom', title: 'Custom colour' }, picker);
  if (!SWATCHES.some(x => x[1] === current)) { custom.classList.add('on'); custom.style.background = current; }
  picker.addEventListener('change', () => { select(custom); custom.style.background = picker.value; pick(picker.value); });
  box.append(...ready, custom);
  return box;
}

const putLabel = (rec, data) => window.api.put({ id: rec && rec.id, type: 'label', eventId: 'shared', data });
async function setColor(label, color) {
  const old = labelRecord(label);
  const { color: _, ...rest } = old ? old.data : { label };
  await putLabel(old, color === PLAIN ? rest : { ...rest, color });
}
const setOrder = labels => putList('shared', 'labels', labels);
// Renames the label on every entry on every tab; an empty new name removes it. The entries stay.
async function renameLabel(from, to) {
  const taken = to && labelsOf().includes(to); // joining an existing label, which keeps its own colour
  for (const r of labelled().sort((a, b) => a.updatedAt - b.updatedAt)) {
    const before = labelsIn(r);
    if (!before.includes(from)) continue;
    const { label, category, activity, ...rest } = r.data;
    const put = data => window.api.put({ id: r.id, type: r.type, eventId: r.eventId, data });
    if (r.type !== 'label') await put({ ...rest, labels: [...new Set(before.map(x => x === from ? to : x).filter(Boolean))] });
    else if (to && !taken) await put({ ...r.data, label: to });
    else await window.api.remove(r.id);
  }
  const placed = placedIn('shared', 'labels');
  if (placed && placed.has(from)) await setOrder([...new Set([...placed.keys()].map(x => x === from ? to : x).filter(Boolean))]);
}

// Every change here is saved as soon as it is made.
function editLabels() {
  let queue = Promise.resolve(); // one change at a time, each seeing the one before
  const save = job => { queue = queue.then(job).then(refresh).catch(fail); return queue; };
  const redraw = () => editLabels();
  const enter = action => e => { if (e.key === 'Enter') { e.preventDefault(); action(e.target); } };

  const name = h('input', { name: 'newName', placeholder: 'Type a name', 'aria-label': 'New label name' });
  let chosen = PLAIN;
  const add = () => {
    const label = name.value.trim();
    if (!label) return name.focus();
    const same = labelsOf().find(l => l.toLowerCase() === label.toLowerCase());
    if (same) return toast(`"${same}" is already there.`);
    save(() => setColor(label, chosen)).then(redraw);
  };
  name.addEventListener('keydown', enter(add));

  const rows = labelsOf().map((label, i) => {
    let current = label;
    const box = h('input', { name: 'l' + i, 'aria-label': `Name of label ${label}`, onkeydown: enter(el => el.blur()) });
    box.value = label;
    box.addEventListener('change', () => {
      const to = box.value.trim();
      if (!to) { box.value = current; return; }
      let joined = false;
      save(async () => {
        if (to === current) return;
        joined = labelsOf().includes(to);
        await renameLabel(current, to);
        current = to;
      }).then(() => { if (joined) redraw(); });
    });
    const remove = h('button', { type: 'button', class: 'small ghost danger', onclick: () => {
      if (remove.textContent === 'Delete') { remove.textContent = 'Sure?'; return; }
      save(() => renameLabel(current, '')).then(redraw);
    } }, 'Delete');
    const handle = grip(`label ${label}`);
    const row = h('div', { class: 'label-row' }, handle, box,
      swatches(colorOf(label) || PLAIN, color => save(() => setColor(current, color))), remove);
    return movable(row, handle, () => current, parent => { const names = orderIn(parent); save(() => setOrder(names)); });
  });

  openModal('Edit labels', [
    h('div', { class: 'new-label' }, name, swatches(PLAIN, color => { chosen = color; }),
      h('button', { type: 'button', class: 'primary', onclick: add }, 'Add label')),
    rows.length ? h('p', { class: 'hint' }, 'Labels are shared by all tabs. Type over a name to rename it, click a colour, or hold \u283F and drag to change the order. Changes save by themselves. Deleting a label keeps the entries.')
      : h('p', { class: 'empty' }, 'No labels yet.'),
    ...rows
  ], '', null);
}

function editEvent(rec) {
  const others = stalls();
  openModal(rec ? 'Edit event' : 'New stall or camp', [
    input({ name: 'name', label: 'Name', required: true }, rec && rec.data.name),
    input({ name: 'kind', label: 'Type (not needed)' }, rec && rec.data.kind),
    !rec && others.length > 0 && input({ name: 'copy', label: 'Copy your fields from', kind: 'select', options: [['', 'Do not copy'], ...others.map(e => [e.id, e.data.name])] })
  ], rec ? 'Save' : 'Create', async form => {
    const data = { ...(rec ? rec.data : { created: Date.now() }), name: form.elements.namedItem('name').value.trim(), kind: form.elements.namedItem('kind').value.trim() };
    if (!data.name) throw new Error('Enter a name.');
    const id = await window.api.put({ id: rec && rec.id, type: 'event', data });
    const from = form.elements.namedItem('copy') && form.elements.namedItem('copy').value;
    if (from) {
      for (const f of S.records.filter(r => r.type === 'field' && r.eventId === from && r.data.builtin !== '_rows')) {
        await window.api.put({ id: f.data.builtin ? builtinId(id, f.data.section, f.data.builtin) : undefined, type: 'field', eventId: id, data: f.data });
      }
    }
    ui.tab = id;
    ui.section = 'dashboard';
  }, true);
}

// ---------- welcome ----------
// Shown when the app opens on a laptop that is not signed in. The first time, the three setup values
// are needed as well; they are saved after a successful sign-in, so later there is only the button.
function showWelcome() {
  const close = () => { $('#welcome').hidden = true; document.body.classList.remove('welcoming'); };
  const boxes = S.syncSetUp ? [] : [
    input({ name: 'config', label: 'Firebase config (paste the whole block)', kind: 'area' }),
    input({ name: 'clientId', label: 'Google client ID' }),
    input({ name: 'clientSecret', label: 'Google client secret', kind: 'password' })];
  const message = h('p', { class: 'hint', role: 'status' });
  const form = h('form', { class: 'card', onsubmit: async e => {
    e.preventDefault();
    const get = n => (form.elements.namedItem(n) || { value: '' }).value.trim();
    message.textContent = 'Finish signing in in your browser.';
    try {
      await window.api.signIn({ config: get('config'), clientId: get('clientId'), clientSecret: get('clientSecret') });
    } catch (err) {
      message.textContent = err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      return;
    }
    await refresh();
    close();
    if (S.status.state === 'error') toast(S.status.message);
  } },
    h('img', { src: 'logo.png', alt: 'TrackWise, expense and data tracker' }),
    h('p', {}, 'Sign in to share your entries between laptops.'),
    boxes.length > 0 && h('p', { class: 'hint' }, 'First time on this laptop: fill in these three, then sign in.'),
    boxes,
    h('button', { type: 'submit', class: 'primary' }, 'Sign in with Google'),
    message,
    h('button', { type: 'button', class: 'ghost', onclick: close }, 'Continue without signing in'));
  $('#welcome').replaceChildren(form);
  $('#welcome').hidden = false;
  document.body.classList.add('welcoming');
}

// ---------- damaged data file ----------
function showDamaged() {
  const { copy } = S.damaged;
  const message = h('p', { class: 'hint', role: 'status' });
  const then = action => async () => {
    try {
      await action();
      await refresh();
    } catch (e) { message.textContent = e.message; return; }
    $('#welcome').hidden = true;
    document.body.classList.remove('welcoming');
    if (!S.account) showWelcome();
  };
  const when = copy && (copy.reason === 'daily' ? niceDate(copy.time) : new Date(copy.time).toLocaleString('en-IN'));
  $('#welcome').replaceChildren(h('div', { class: 'card damaged' },
    h('h2', {}, 'Your data file could not be read'),
    h('p', {}, copy ? `Your saved copies are safe. The latest is from ${when}, with ${copy.entries} entries.`
      : 'There is no saved copy on this laptop. Continue, then sign in, or use Settings > Restore from backup.'),
    copy && h('button', { type: 'button', class: 'primary', onclick: then(() => window.api.recover()) }, 'Bring back the latest copy'),
    h('button', { type: 'button', class: 'ghost', onclick: then(() => window.api.startEmpty()) }, copy ? 'Continue without it' : 'Continue'),
    message));
  $('#welcome').hidden = false;
  document.body.classList.add('welcoming');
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
      act('Version history…', openVersions),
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

const VERSION_KINDS = { daily: 'Start of the day', auto: 'Saved automatically', 'before-import': 'Before an import',
  'before-restore': 'Before a restore', 'before-update': 'Before an app update' };

async function openVersions() {
  const versions = await window.api.versions();
  const when = v => v.reason === 'daily' ? niceDate(v.time) : new Date(v.time).toLocaleString('en-IN');
  openModal('Version history', versions.length
    ? [h('p', { class: 'hint' }, 'Copies saved on this laptop. Restoring one changes the data on every laptop.'),
      table([['Saved'], ['Why'], ['Entries', 'num'], ['']], versions.map(v => h('tr', {},
        h('td', {}, when(v)), h('td', {}, VERSION_KINDS[v.reason] || v.reason), h('td', { class: 'num' }, String(v.entries)),
        h('td', {}, h('button', { type: 'button', class: 'small', onclick: () => confirmRestore(v, when(v)) }, 'Restore')))))]
    : [h('p', {}, 'No versions yet.')], '', null);
}

function confirmRestore(version, when) {
  openModal('Restore this version?', [
    h('p', {}, `Everything goes back to how it was at: ${when}.`),
    h('p', {}, 'This happens on every laptop, and removes changes made since then, including other people\'s. What you have now is saved as a version first, so you can undo this.')
  ], 'Restore', async () => {
    const count = await window.api.rollback(version.name);
    toast(count ? `Restored. ${count} entries changed.` : 'Nothing was different.');
  });
}

// ---------- views ----------
const tone = n => n > 0 ? 'good' : n < 0 ? 'bad' : '';
const tile = (label, value, cls = '') => h('div', { class: 'card tile ' + cls }, h('small', {}, label), h('b', {}, value));

function tiles(s, dated, [inName, outName] = ['Money in', 'Money out']) {
  return h('div', { class: 'tiles' },
    tile(inName, money(s.received)),
    tile(outName, money(s.spent), 'out'),
    tile(s.profit < 0 ? 'Cash loss' : 'Cash profit', money(Math.abs(s.profit)), tone(s.profit)));
}

// Horizontal bars. Each row is [label, out] or [label, out, in].
// Sections (and chart lines) put out of sight, remembered on this laptop.
const hiddenKeys = () => JSON.parse(localStorage.getItem('hidden') || '[]');
function setHidden(key, hide) {
  localStorage.setItem('hidden', JSON.stringify(hide ? [...hiddenKeys(), key] : hiddenKeys().filter(k => k !== key)));
  render();
}
const hideButton = (key, text) => h('button', { type: 'button', class: 'small ghost', 'aria-label': `Hide ${text}`, title: 'Hide this', onclick: () => setHidden(key, true) }, 'Hide');
const hiddenBar = list => list.length > 0 && h('div', { class: 'bar hidden-bar' }, h('span', { class: 'hint' }, 'Hidden:'),
  list.map(([key, text]) => h('button', { type: 'button', class: 'chip small', onclick: () => setHidden(key, false) }, `Show ${text}`)));

// "keyOf", if given, lets each line be hidden.
function chart(title, rows, paired, tone = '', [inName, outName] = ['Money in', 'Money out'], keyOf, note) {
  const gone = keyOf ? rows.filter(r => hiddenKeys().includes(keyOf(r[0]))) : [];
  rows = rows.filter(r => !gone.includes(r));
  const max = Math.max(1, ...rows.flatMap(r => r.slice(1)));
  const bar = (v, cls, name) => h('div', { class: 'fill ' + cls, width: (v / max * 100) + '%', title: `${name}: ${money(v)}` });
  return h('div', { class: 'card' }, h('h2', {}, title),
    paired && h('div', { class: 'legend' }, ['in', 'out'].map(k => h('span', {}, h('i', { class: 'fill ' + (k === 'in' ? 'in' : '') }), k === 'in' ? inName : outName))),
    rows.length ? rows.map(([label, out, inn]) => h('div', { class: 'row' },
      h('span', { title: label }, label, keyOf && h('br'), keyOf && hideButton(keyOf(label), label)),
      h('div', { class: 'track' }, paired && bar(inn, 'in', inName), bar(out, tone, tone ? inName : outName)),
      h('span', {}, paired ? [money(inn), h('br'), money(out)] : money(out))))
      : h('p', { class: 'empty' }, gone.length ? 'All lines are hidden.' : 'Nothing added yet.'),
    hiddenBar(gone.map(r => [keyOf(r[0]), r[0]])),
    note && h('p', { class: 'hint' }, note));
}

function svg(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}
const hover = text => svg('title', {}, text); // shown when the mouse rests on a shape

// Money in beside money out for each month, the latest 12 at most.
function monthChart(s, [inName, outName] = ['Money in', 'Money out']) {
  const { months, undated } = Calc.monthly(s.income, s.expenses);
  const shown = months.slice(-12);
  const notes = [
    months.length > shown.length && 'Showing the latest 12 months.',
    undated && `Left out: ${undated} ${undated === 1 ? 'entry' : 'entries'} without a date.`
  ].filter(Boolean).join(' ');
  const card = (...kids) => h('div', { class: 'card' }, h('h2', {}, 'Month by month'), ...kids, notes && h('p', { class: 'hint' }, notes));
  if (!shown.length) return card(h('p', { class: 'empty' }, 'No entries with a date yet.'));
  const W = 640, left = 70, base = 232, top = 14;
  // A round step, so the four lines read as whole amounts.
  const most = Math.max(1, ...shown.flatMap(m => [m.in, m.out]));
  const size = 10 ** Math.floor(Math.log10(most / 4));
  const step = [1, 2, 2.5, 5, 10].map(x => x * size).find(x => x * 4 >= most);
  const y = v => base - Math.max(0, v) / (step * 4) * (base - top);
  const slot = (W - left) / Math.max(shown.length, 5);
  const width = Math.min(30, slot * 0.36);
  const years = new Set(shown.map(m => m.month.slice(0, 4))).size > 1;
  const name = month => new Date(month + '-15').toLocaleString('en-IN', years ? { month: 'short', year: '2-digit' } : { month: 'short' });
  const bar = (x, v, side, label) => {
    const up = y(v), r = Math.min(4, base - up);
    return svg('path', { class: side, d: `M${x} ${base}V${up + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${base}Z` }, hover(`${label}: ${money(v)}`));
  };
  const plot = svg('svg', { class: 'months', viewBox: `0 0 ${W} 262` });
  for (let i = 0; i <= 4; i++) {
    plot.append(svg('line', { x1: left, x2: W, y1: y(step * i), y2: y(step * i) }),
      svg('text', { x: left - 8, y: y(step * i) + 4, 'text-anchor': 'end' }, money(step * i)));
  }
  shown.forEach((m, i) => {
    const mid = left + slot * (i + 0.5);
    plot.append(bar(mid - width - 1, m.in, 'in', `${name(m.month)}, ${inName}`), bar(mid + 1, m.out, 'out', `${name(m.month)}, ${outName}`),
      svg('text', { class: 'month', x: mid, y: base + 20, 'text-anchor': 'middle' }, name(m.month)));
  });
  return card(h('div', { class: 'legend' }, ['in', 'out'].map(k => h('span', {}, h('i', { class: 'fill ' + (k === 'in' ? 'in' : '') }), k === 'in' ? inName : outName))), plot);
}

const byLabel = list => Calc.groupBy(list.flatMap(r => (labelsIn(r).length ? labelsIn(r) : ['']).map(label => ({ data: { label, amount: r.data.amount } }))), 'label');

// "above", if given, is one text for each column, written over its heading.
const table = (heads, rows, above) => h('table', {},
  h('thead', {}, above && h('tr', { class: 'sums' }, above.map((t, i) => h('th', { class: heads[i][1] || '' }, t))), h('tr', {}, heads.map(([t, cls]) => h('th', { class: cls || '' }, t)))),
  h('tbody', {}, rows));

function openExport(eventIds, name, from = '', to = '') {
  const as = (format, text, hint) => h('div', { class: 'bar' },
    h('button', { type: 'button', onclick: async () => {
      try {
        const saved = await window.api.export({ filter: { eventIds, from, to }, name, format });
        if (saved) { $('#modal').close(); toast('Saved to ' + saved); }
      } catch (e) {
        toast('Could not save. Close the file if it is open, then try again.');
      }
    } }, text), h('span', { class: 'hint' }, hint));
  openModal('Export', [
    as('xlsx', 'Excel', 'One file with a sheet for each list'),
    as('csv', 'CSV', 'A folder with one file for each list'),
    as('pdf', 'PDF', 'For printing or sending')
  ], 'Export', null);
}

// ---------- import ----------
const IMPORT_TYPES = [['', 'Do not import'], ['expense', 'Expenses'], ['income', 'Income'], ['buyer', 'Kit buyers'], ['student', 'Class students']];

function openImport(eventId) {
  openModal('Import from a spreadsheet', [
    h('p', { class: 'hint' }, 'Works with Excel (.xlsx, .xls, .xlsm, .xlsb), OpenDocument (.ods), CSV and TSV. You can check the columns before anything is added.'),
    h('div', { class: 'bar' },
      h('button', { type: 'button', class: 'primary', onclick: async () => {
        try {
          const sheets = await window.api.chooseImport();
          if (sheets) previewImport(eventId, sheets);
        } catch (e) { fail(e); }
      } }, 'Choose file…'),
      h('button', { type: 'button', onclick: async () => {
        try {
          const saved = await window.api.template();
          if (saved) toast('Saved to ' + saved);
        } catch (e) { fail(e); }
      } }, 'Save blank template…'))
  ], 'Import', null);
}

function previewImport(eventId, sheets) {
  if (!sheets.length) return toast('There is nothing to import in that file.');
  const hasIncome = sheets.some(s => ImportMap.sheetType(s.name, s.headers) === 'income');
  const plans = sheets.map((sheet, i) => {
    const kind = h('select', { name: 'kind' + i, onchange: () => columns() }, IMPORT_TYPES.map(([v, t]) => h('option', { value: v }, t)));
    kind.value = ImportMap.sheetType(sheet.name, sheet.headers);
    const holder = h('div');
    let picks = [];
    const columns = () => {
      const type = kind.value;
      if (!type) { picks = []; holder.replaceChildren(); return; }
      const custom = customFields(type === 'student' ? CLASSES.id : eventId, type).map(f => ['c_' + f.id, f.data.label]);
      const guessed = ImportMap.guess(type, sheet.headers, { hasIncome, custom });
      const options = [['', 'Leave out'], ...ImportMap.FIELDS[type].map(f => [f[0], f[1]]), ...custom];
      picks = sheet.headers.map((head, j) => {
        const pick = h('select', { 'aria-label': `Column ${head}` }, options.map(([v, t]) => h('option', { value: v }, t)));
        pick.value = guessed[j];
        return pick;
      });
      holder.replaceChildren(table([['In your file'], ['First row'], ['Goes into']], sheet.headers.map((head, j) =>
        h('tr', {}, h('td', {}, head || '(no heading)'), h('td', {}, sheet.rows[0].cells[j] || ''), h('td', {}, picks[j])))));
    };
    columns();
    return { sheet, kind, map: () => picks.map(p => p.value), box: h('div', { class: 'sheet' }, h('label', {}, `"${sheet.name}" (${sheet.rows.length} rows) is`, kind), holder) };
  });
  openModal('Check the columns', plans.map(p => p.box), 'Import', async () => {
    const chosen = plans.filter(p => p.kind.value).map(p => ({ sheet: p.sheet, type: p.kind.value, map: p.map() }));
    if (!chosen.length) throw new Error('Choose what at least one sheet is.');
    const button = $('#modal .actions .primary');
    const result = await runImport(eventId, chosen, (done, total) => { button.textContent = `Adding ${done} of ${total}…`; });
    await refresh();
    // Shown after this popup has closed.
    setTimeout(() => showImportResult(result));
  });
}

function showImportResult({ added, repeats, problems }) {
  openModal('Import finished', [
    h('p', {}, `${added} added.`),
    repeats ? h('p', {}, `${repeats} left out because they are already there.`) : null,
    problems.length ? h('p', {}, `${problems.length} could not be added:`) : null,
    ...problems.slice(0, 15).map(p => h('p', { class: 'hint' }, p))
  ].filter(Boolean), '', null);
}

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

// Turns one spreadsheet row into the values a form would give.
function rowValues(type, headers, map, cells) {
  const v = {};
  map.forEach((field, j) => { if (field) v[field] = cells[j] || ''; });
  const heading = field => headers[map.indexOf(field)];
  for (const field of ['quantity', 'rate', 'amount', 'payQty', 'payAmount', 'age']) {
    if (v[field] === undefined || (type === 'expense' && field === 'quantity' && v[field] === '-')) continue;
    const n = ImportMap.toNumber(v[field]);
    if (n === null) throw new Error(`"${v[field]}" in ${heading(field)} is not a number.`);
    v[field] = n;
  }
  if (v.date !== undefined) {
    const date = ImportMap.toDate(v.date);
    if (date === null) throw new Error(`"${v.date}" is not a date. Use day/month/year.`);
    v.date = date;
  }
  v.labels = [...new Set(String(v.label || '').split(/[,;]/).map(x => x.trim()).filter(Boolean))];
  v.label = JSON.stringify(v.labels);
  // Without an amount there is no payment, so keep what was written in the notes instead.
  if (isPerson(type) && !v.payAmount && v.payFor) v.notes = [v.notes, v.payFor].filter(Boolean).join('. ');
  if (isPerson(type) && !v.payAmount) v.payFor = v.payQty = '';
  return v;
}

async function runImport(eventId, chosen, progress) {
  await window.api.snapshot('before-import');
  const before = S.records;
  const added = new Set(); // customers this import created
  const result = { added: 0, repeats: 0, problems: [] };
  const order = ['buyer', 'student', 'expense', 'income']; // customers first, so payments can find them
  const total = chosen.reduce((n, c) => n + c.sheet.rows.length, 0);
  let done = 0;
  for (const { sheet, type, map } of [...chosen].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type))) {
    // A file this app exported names the stall on each row; take this one's rows if it has any.
    const at = sheet.headers.findIndex(x => same(x, 'Event'));
    const tabName = type === 'student' ? CLASSES.data.name : (events().find(e => e.id === eventId) || CLASSES).data.name;
    const mine = at >= 0 && sheet.rows.some(r => same(r.cells[at], tabName));
    for (const { line, cells } of sheet.rows) {
      progress(++done, total);
      if (mine && !same(cells[at], tabName)) continue;
      try {
        const v = rowValues(type, sheet.headers, map, cells);
        const target = type === 'student' || (type === 'income' && v.labels.includes('Class fee')) ? CLASSES.id : eventId;
        if (type === 'buyer' && target === CLASSES.id) throw new Error('Kit buyers go into a stall. Import them from that stall.');
        const match = r => r.type === type && r.eventId === target;
        const repeat = isPerson(type)
          ? before.some(r => match(r) && same(r.data.child, v.child) && same(r.data.parent, v.parent) && same(r.data.phone, v.phone))
          : before.some(r => match(r) && same(r.data.date, v.date) && same(r.data[type === 'expense' ? 'item' : 'source'], v[type === 'expense' ? 'item' : 'source']) &&
              Calc.num(r.data.amount) === Calc.num(v.amount || (v.rate && times(v.quantity || '', v.rate))) &&
              (type === 'expense' || same(personName(before.find(p => p.id === r.data.personId)) || r.data.payer, v.payer)));
        // The same payment written on the person's row and again under Income is counted once.
        const twice = type === 'income' && v.payer && S.records.some(p => added.has(p.id) && p.eventId === target &&
          (same(p.data.child, v.payer) || same(p.data.parent, v.payer)) && ownPayment(p.id) && Calc.num(ownPayment(p.id).data.amount) === Calc.num(v.amount));
        if (repeat || twice) { result.repeats++; continue; }
        const known = new Set(S.records.map(r => r.id));
        await saveEntry(type, target, null, name => name === 'label' ? v.label : String(v[name] ?? ''));
        S = await window.api.state();
        for (const r of S.records) if (!known.has(r.id) && isPerson(r.type)) added.add(r.id);
        result.added++;
      } catch (e) {
        result.problems.push(`${sheet.name}, row ${line}: ${e.message}`);
      }
    }
  }
  return result;
}

function everyone(ids) {
  const holder = h('div');
  const columns = [...personColumns, ['Where', r => (events().find(e => e.id === r.eventId) || { data: {} }).data.name], ['Labels', labelsIn, 'tag'], paidColumn];
  const people = S.records.filter(r => isPerson(r.type) && ids.includes(r.eventId));
  const draw = () => {
    const q = ui.search.toLowerCase();
    holder.replaceChildren(...[['buyer', 'All kit buyers'], ['student', 'All class students']].map(([type, title]) => {
      const rows = people.filter(r => r.type === type && (!q || columns.some(c => String(c[1](r) ?? '').toLowerCase().includes(q))));
      return h('div', { class: 'card people' }, h('h2', {}, title), rows.length
        ? table(columns.map(c => [c[0], c[2]]), rows.map(r => h('tr', {}, columns.map(c => cell(c, r)))))
        : h('p', { class: 'empty' }, q ? 'Nothing matches your search.' : 'Nobody added yet.'));
    }));
  };
  draw();
  return people.length ? [h('div', { class: 'bar people' }, h('input', { id: 'search', placeholder: 'Search people by name or phone', value: ui.search, oninput: e => { ui.search = e.target.value; draw(); } })), holder] : [];
}

function overview() {
  const list = events(); // Overview always shows everything
  const ids = list.map(e => e.id);
  const dated = !!(ui.from || ui.to);
  const s = Calc.stats(S.records, ids, ui.from, ui.to);
  const date = key => h('input', { type: 'date', value: ui[key], onchange: e => { ui[key] = e.target.value; render(); } });
  const bar = h('div', { class: 'bar' },
    'From', date('from'), 'to', date('to'),
    dated && h('button', { onclick: () => { ui.from = ui.to = ''; render(); } }, 'Clear dates'),
    h('button', { class: 'push', onclick: () => openExport(ids, `Overview ${today()}`, ui.from, ui.to) }, 'Export'));
  if (!stalls().length && !S.records.some(r => r.eventId === CLASSES.id || r.eventId === KITS.id)) {
    return [h('div', { class: 'card' }, h('h2', {}, 'Start by adding a stall or camp'),
      h('p', {}, 'Each one gets its own tab with expenses, income and customers.'),
      h('button', { class: 'primary', onclick: () => editEvent() }, '+ New stall or camp'))];
  }
  // On its own, the Kits line is only what was sold or bought at no stall.
  const rows = list.map(e => ({ e: e.id === KITS.id ? { ...e, data: { ...e.data, name: 'Kits (not at a stall)' } } : e, s: Calc.stats(S.records, [e.id], ui.from, ui.to) }));
  const undated = dated ? S.records.filter(r => (r.type === 'income' || r.type === 'expense') && ids.includes(r.eventId) && !r.data.date).length : 0;
  const twice = list => list.some(r => labelsIn(r).length > 1) ? 'An entry with two or more labels is counted under each of them.' : '';
  return [bar, undated > 0 && h('p', { class: 'hint' }, `${undated} ${undated === 1 ? 'entry' : 'entries'} without a date ${undated === 1 ? 'is' : 'are'} not counted.`), tiles(s, dated),
    stillToPay(ids),
    h('div', { class: 'cards' }, monthChart(s), chart('Where the money comes from', byLabel(s.income), false, 'in', undefined, undefined, twice(s.income))),
    h('div', { class: 'cards' },
      chart('By event', rows.map(x => [x.e.data.name, x.s.spent, x.s.received]), true),
      chart('Spending by label', byLabel(s.expenses), false, '', undefined, undefined, twice(s.expenses))),
    h('div', { class: 'card' }, h('h2', {}, 'Events compared'), table(
      [['Event'], ['Type'], ['Money in', 'num'], ['Money out', 'num'], ['Cash profit', 'num']],
      rows.map(x => h('tr', {}, h('td', {}, x.e.data.name), h('td', {}, x.e.data.kind),
        [x.s.received, x.s.spent].map(v => h('td', { class: 'num' }, money(v))),
        h('td', { class: 'num ' + tone(x.s.profit) }, money(x.s.profit)))))),
    ...everyone(ids)];
}

function deleteEntry(type, r) {
  const payments = isPerson(type) ? paymentsOf(r.id) : [];
  if (!payments.length) return confirmBox('Delete this entry?', 'It will be removed from both laptops after they sync.', () => window.api.remove(r.id));
  const name = personName(r);
  const too = h('input', { type: 'checkbox', name: 'payments' });
  openModal(`Delete ${name}?`, [
    h('p', {}, `${name} has paid ${money(paid(r.id))}. The payment stays in the accounts, with their name on it.`),
    h('label', { class: 'check' }, too, 'Delete the payment too')
  ], 'Delete', async () => {
    for (const p of payments) {
      if (too.checked) await window.api.remove(p.id);
      else await window.api.put({ id: p.id, type: 'income', eventId: p.eventId, data: { ...p.data, personId: '', fromPerson: false, payer: name, noBuyer: true } });
    }
    await window.api.remove(r.id);
  });
}

// A table row you can type in. Unsaved changes are kept, so a redraw or a sync does not lose them.
const UNDER_MORE = ['paidBy', 'payer', 'notes'];

function editableRow(type, eventId, r, specs, extras) {
  const start = entryValues({ ...r.data, id: r.id });
  const draft = ui.drafts[r.id] || {};
  const controls = {};
  const initial = {};
  const words = []; // what Search looks through
  const stored = name => start(name) === true ? '1' : String(start(name) || (start(name) === 0 ? 0 : ''));
  const get = name => controls[name] ? controls[name].value.trim() : stored(name);
  const saveButton = h('button', { class: 'small primary', onclick: () => commit() }, 'Save');
  const mark = () => {
    const changed = Object.keys(controls).filter(n => controls[n].value !== initial[n]);
    if (changed.length) {
      ui.drafts[r.id] = Object.fromEntries(changed.map(n => [n, controls[n].value]));
      ui.draftAt[r.id] = { tab: ui.tab, type };
    } else delete ui.drafts[r.id];
    saveButton.style.visibility = changed.length ? 'visible' : 'hidden';
  };
  let saving = null;
  const commit = () => saving || (saving = (async () => {
    try {
      await saveEntry(type, eventId, S.records.find(x => x.id === r.id) || r, get); // as it is now, after any sync
      delete ui.drafts[r.id];
      await refresh();
      return true;
    } catch (e) { fail(e); return false; } finally { saving = null; }
  })());
  const boxFor = sp => {
    // Plain text goes in a box that grows downwards, so all of it can be read.
    const wraps = !sp.kind || sp.kind === 'text' || sp.kind === 'area' || sp.kind === 'tel';
    const box = input(wraps ? { ...sp, kind: 'area', suggest: null } : sp, start(sp.name) ?? '');
    const el = box.querySelector(sp.kind === 'labels' ? 'input' : 'input, select, textarea');
    el.removeAttribute('required');
    el.setAttribute('aria-label', sp.label);
    if (el.tagName === 'TEXTAREA') el.rows = 1;
    controls[sp.name] = el;
    initial[sp.name] = el.value;
    words.push(sp.kind === 'labels' ? JSON.parse(el.value).join(' ') : el.tagName === 'SELECT' ? (el.value ? el.selectedOptions[0].text : '') : el.type === 'date' ? niceDate(el.value) : el.value);
    if (sp.name in draft) { el.value = draft[sp.name]; if (el.redraw) el.redraw(); }
    el.addEventListener('input', mark);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && sp.kind !== 'area') { e.preventDefault(); commit(); } });
    return { box, el };
  };
  const main = specs.filter(sp => !UNDER_MORE.includes(sp.name));
  const hidden = specs.filter(sp => UNDER_MORE.includes(sp.name));
  words.push(...hidden.map(sp => String(start(sp.name) ?? ''))); // Search looks under "More" too
  const cells = main.map(sp => {
    const { box, el } = boxFor(sp);
    return h('td', { class: 'edit ' + (sp.name === 'label' ? 'label' : sp.kind || 'text') }, sp.kind === 'labels' ? box : el);
  });
  if (type === 'expense') {
    // Worked out together, so a hidden quantity or rate still has a box, out of sight.
    for (const name of ['quantity', 'rate']) {
      if (controls[name]) continue;
      controls[name] = h('input', { type: 'hidden', name });
      controls[name].value = initial[name] = stored(name);
    }
    for (const name of ['amountAuto', 'qtyAuto']) {
      const flag = controls[name] = h('input', { type: 'hidden', name });
      flag.value = initial[name] = start(name) ? '1' : '';
      if (name in draft) flag.value = draft[name];
    }
    autoAmount(controls, mark);
  }
  // "More" opens the rest in a popup. It saves only what is in the popup.
  const moreButton = hidden.length && h('button', {
    class: 'small ghost',
    onclick: () => openModal('More details', hidden.map(sp => input(sp, start(sp.name) ?? '')), 'Save',
      form => saveEntry(type, eventId, r, name => form.elements.namedItem(name) ? form.elements.namedItem(name).value.trim() : stored(name)), true)
  }, 'More');
  const row = h('tr', { 'data-id': r.id }, cells, extras.map(c => cell(c, r)),
    h('td', { class: 'num' }, saveButton, ' ', moreButton || null, ' ',
      !r.sale && h('button', { class: 'small ghost danger', onclick: () => deleteEntry(type, r) }, 'Delete')));
  mark();
  return { row, main, commit, text: [...words, ...extras.map(c => c[1](r))].join('\n').toLowerCase() };
}

// The expense made by ticking has an id worked out from the item, so two laptops cannot make two.
async function setPaid(id, done) {
  const item = S.records.find(r => r.id === id);
  const { payee, what, amount } = item.data;
  await window.api.put({ id, type: 'topay', eventId: item.eventId, data: { ...item.data, paid: done } });
  if (!done) await window.api.remove('paid-' + id);
  else await window.api.put({ id: 'paid-' + id, type: 'expense', eventId: item.eventId, data: {
    date: today(), item: what || payee, quantity: '', rate: '', amount, paidBy: '', notes: `Paid to ${payee}`, group: item.data.group, labels: labelsIn(item), custom: {}, added: Date.now() } });
  await refresh();
}

// A To pay row: a tick box in front. A paid one is crossed out and cannot be typed in until unticked.
function payRow(eventId, r, specs) {
  const tick = h('input', { type: 'checkbox', name: 'paid', 'aria-label': `Paid ${r.data.payee}`, title: r.data.paid ? 'Untick if not paid after all' : 'Tick when paid' });
  tick.checked = !!r.data.paid;
  if (!r.data.paid) {
    const x = editableRow('topay', eventId, r, specs, []);
    tick.addEventListener('change', async () => {
      if (!await x.commit()) { tick.checked = false; return; } // anything typed in the row is saved first
      await setPaid(r.id, true).catch(fail);
      toast('Added to Expenses');
    });
    x.row.prepend(h('td', { class: 'tick' }, tick));
    return x;
  }
  tick.addEventListener('change', () => setPaid(r.id, false).then(() => toast('Taken out of Expenses')).catch(fail));
  const value = sp => {
    const v = sp.custom ? (r.data.custom || {})[sp.name.slice(2)] : r.data[sp.name];
    if (sp.kind === 'labels') return labelsIn(r).join(', ');
    return sp.kind === 'date' ? niceDate(v) : sp.name === 'amount' ? money(Calc.num(v)) : String(v ?? '');
  };
  const row = h('tr', { class: 'paid' }, h('td', { class: 'tick' }, tick),
    specs.map(sp => h('td', { class: sp.kind === 'number' ? 'num' : '' }, value(sp))),
    h('td', { class: 'num' }, h('button', { class: 'small ghost danger', onclick: () => confirmBox('Remove from this list?', 'The payment stays under Expenses.', () => window.api.remove(r.id)) }, 'Delete')));
  return { row, main: specs, text: specs.map(value).join('\n').toLowerCase() };
}

// Unpaid items from every tab being looked at, soonest first.
function stillToPay(ids) {
  const list = S.records.filter(r => r.type === 'topay' && !r.data.paid && ids.includes(r.eventId))
    .sort((a, b) => byDate(1)(a, b) || added(a) - added(b));
  if (!list.length) return null;
  const where = r => (events().find(e => e.id === r.eventId) || { data: {} }).data.name;
  return h('div', { class: 'card owed' }, h('h2', {}, `Still to pay: ${money(list.reduce((t, r) => t + Calc.num(r.data.amount), 0))}`),
    table([['Pay to'], ['For what'], ['Event'], ['Pay by'], ['Amount', 'num']], list.map(r => {
      const late = r.data.due && r.data.due < today();
      return h('tr', {}, h('td', {}, r.data.payee), h('td', {}, r.data.what || ''), h('td', {}, where(r)),
        h('td', { class: late ? 'bad' : '' }, niceDate(r.data.due) + (late ? ' (overdue)' : '')), h('td', { class: 'num' }, money(Calc.num(r.data.amount))));
    })));
}

// Ways to arrange a list. "added" is when the entry was first made, which editing does not change.
const added = r => r.data.added || r.updatedAt;
const byText = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' });
// Entries without a date go last, whichever way round.
const dateOf = r => r.data.date || r.data.due || '';
const byDate = way => (a, b) => (!dateOf(a) - !dateOf(b)) || way * byText(dateOf(a), dateOf(b));
// Rows dragged by hand keep their own places. Kits has its own, so that dragging there moves nothing elsewhere.
const orderKey = eventId => eventId === KITS.id ? 'kitsOrder' : 'order';

function sortsFor(type, eventId) {
  const key = orderKey(eventId);
  const placed = placedIn(eventId, type);
  const place = r => placed ? placed.get(r.id) ?? -1 : r.data[key] ?? -1;
  const amount = r => isPerson(type) ? paid(r.id) : Calc.num(r.data.amount);
  const name = r => isPerson(type) ? personName(r) : type === 'expense' ? r.data.item : type === 'topay' ? r.data.payee : r.data.source;
  return [
    ...(isPerson(type) ? [] : type === 'topay' ? [['due-soon', 'Pay by: soonest first', byDate(1)], ['due-late', 'Pay by: latest first', byDate(-1)]]
      : [['date-new', 'Date: newest first', byDate(-1)], ['date-old', 'Date: oldest first', byDate(1)]]),
    ['mine', 'My order (dragged)', (a, b) => place(a) - place(b)],
    ['added-new', 'Latest added first', (a, b) => added(b) - added(a)],
    ['added-old', 'Oldest added first', (a, b) => added(a) - added(b)],
    ['amount-high', 'Amount: high to low', (a, b) => amount(b) - amount(a)],
    ['amount-low', 'Amount: low to high', (a, b) => amount(a) - amount(b)],
    ['name', 'Name: A to Z', (a, b) => byText(name(a), name(b))]
  ];
}

function listView(type, event) {
  const section = words(event.id, type);
  const sorts = sortsFor(type, event.id);
  const [sortKey, , compare] = sorts.find(x => x[0] === ui.sort) || sorts[0];
  const all = entriesOf(event.id, type)
    .sort((a, b) => (!!a.data.paid - !!b.data.paid) || compare(a, b) || added(b) - added(a)); // paid ones go last
  const arrange = h('select', { class: 'push', 'aria-label': 'Arrange by', title: 'Arrange by', onchange: e => { ui.sort = e.target.value; localStorage.setItem('sort', ui.sort); render(); } },
    sorts.map(([value, text]) => h('option', { value }, text)));
  arrange.value = sortKey;
  const specs = shape(event.id, type, fieldList(event.id, type));
  // Worked-out numbers, which cannot be typed over.
  const extras = [
    ...(isPerson(type) && all.some(r => paid(r.id) !== Calc.num((ownPayment(r.id) || { data: {} }).data.amount)) ? [['Total paid', paidColumn[1], 'num']] : []),
    ...(event.id === KITS.id ? [['Stall', r => r.eventId === KITS.id ? '\u2014' : (events().find(e => e.id === r.eventId) || { data: {} }).data.name]] : [])
  ];
  const holder = h('div', { class: 'card' });
  // In Classes an income's quantity is a number of children.
  const columns = type === 'income' && event.id === CLASSES.id ? specs.map(sp => sp.name === 'quantity' && !sp.renamed ? { ...sp, head: 'Children' } : sp) : specs;
  const build = r => {
    const info = { r, labels: labelsIn(r), amount: isPerson(type) ? paid(r.id) : Calc.num(r.data.amount) };
    const x = type === 'topay' ? payRow(r.eventId, r, specs) : editableRow(type, r.eventId, r, columns, extras);
    const handle = grip('row');
    x.row.prepend(h('td', { class: 'grip' }, handle));
    movable(x.row, handle, () => r.id, body => placeRows(orderIn(body)).catch(fail));
    const counted = x.main.find(sp => sp.name === 'quantity' || sp.name === 'payQty');
    if (counted) info.quantity = String(entryValues({ ...r.data, id: r.id })(counted.name) ?? '').trim();
    return { ...x, ...info };
  };
  // Puts the dragged rows in their new order, in the places those rows had among all of them.
  const placeRows = async ids => {
    const queue = [...ids];
    const order = all.map(r => ids.includes(r.id) ? queue.shift() : r.id);
    if (order.join() === all.map(r => r.id).join()) return;
    await putList(event.id, type, order);
    ui.sort = 'mine';
    localStorage.setItem('sort', 'mine');
    await refresh();
  };
  const rows = all.map(build);
  // Over the quantity column: what it adds up to, and how many rows have no number to add.
  const quantityTotal = list => {
    const numbers = list.map(x => x.quantity).filter(q => q !== '' && Number.isFinite(Number(q))).map(Number);
    if (!numbers.length) return '';
    const empty = list.length - numbers.length;
    return `Total ${Math.round(numbers.reduce((sum, q) => sum + q, 0) * 100) / 100}${empty ? ` (${empty} empty)` : ''}`;
  };
  const tableOf = list => {
    const heads = [['', 'grip'], ...(type === 'topay' ? [['Paid?', 'tick']] : []), ...list[0].main.map(sp => [sp.head || sp.label.split(' (')[0], `col-${sp.name}${sp.kind === 'number' ? ' num' : ''}`]), ...extras.map(c => [c[0], c[2]]), ['']];
    // A customer who paid more than once has a "Total paid" column, and the total goes over that one.
    const totalPaidAt = heads.findIndex(([name]) => name === 'Total paid');
    const amountAt = totalPaidAt >= 0 ? totalPaidAt : heads.findIndex(([, cls]) => /^col-(amount|payAmount)\b/.test(cls || ''));
    // Under "To pay" only what is still unpaid is added up.
    const amounts = type === 'topay' ? `Unpaid ${total(list.filter(x => !x.r.data.paid))}` : `Total ${total(list)}`;
    const above = heads.map(([, cls], i) => i === amountAt ? amounts : /^col-(quantity|payQty)\b/.test(cls || '') ? quantityTotal(list) : '');
    return table(heads, list.map(x => x.row), above.some(Boolean) && above);
  };
  const count = list => `${list.length} ${list.length === 1 ? 'row' : 'rows'}`;
  const total = list => money(list.reduce((sum, x) => sum + x.amount, 0));
  // What a new entry from this tab starts labelled with.
  const starts = event.id === CLASSES.id && type === 'income' ? 'Class fee' : event.id === KITS.id && type !== 'buyer' ? 'Kits' : '';
  const addNew = (preset = {}) => editEntry(type, event.id, starts ? { ...preset, labels: [...new Set([starts, ...(preset.labels || [])])] } : preset);
  // "View by": a section for each value of one field, then the entries with nothing in it. An entry with
  // two labels is in both, so each section gets rows of its own.
  const viewable = specs.filter(sp => viewOn(event.id, type, sp) && (sp.name !== 'group' || sp.options.length)).sort((a, b) => (b.name === 'label') - (a.name === 'label'));
  const by = viewable.find(sp => sp.name === ui.view);
  const viewName = sp => sp.name === 'label' && !sp.renamed ? 'label' : headOf(sp);
  const valuesOf = x => by.name === 'label' ? x.labels
    : [String(entryValues({ ...x.r.data, id: x.r.id })(by.name) ?? '').trim()].filter(Boolean);
  const keyOf = v => by.name === 'label' ? v : v.toLowerCase();
  const gone = new Map(); // hidden sections that have entries, as key to name
  const sectionsOf = list => {
    gone.clear();
    const found = new Map();
    for (const v of list.flatMap(valuesOf)) if (!found.has(keyOf(v))) found.set(keyOf(v), v);
    // Labels and dropdowns keep the order they were put in; dates go newest first; words A to Z.
    const order = by.name === 'label' ? labelsOf() : by.options || [];
    const rank = v => order.includes(v) ? order.indexOf(v) : order.length;
    const values = [...found.values()].sort((a, b) => rank(a) - rank(b) || (by.kind === 'date' ? byText(b, a) : byText(a, b)));
    return [...values, ''].map(value => {
      const mine = list.filter(x => value ? valuesOf(x).some(v => keyOf(v) === keyOf(value)) : !valuesOf(x).length);
      if (!mine.length) return null;
      const text = value ? (by.kind === 'date' ? niceDate(value) : value) : `No ${viewName(by).toLowerCase()}`;
      const name = h('span', { class: 'tag' }, text);
      const key = `${event.id}|${by.name}|${keyOf(value)}`;
      if (hiddenKeys().includes(key)) { gone.set(key, text); return null; }
      if (value && by.name === 'label') paint(name, colorOf(value));
      const preset = by.name === 'label' ? { labels: [value] } : by.custom ? { custom: { [by.name.slice(2)]: value } } : { [by.name]: value };
      return h('div', { class: 'group' },
        h('div', { class: 'bar' }, h('h3', {}, name, ` ${count(mine)} · ${total(mine)}`),
          value && h('button', { class: 'small ghost', onclick: () => addNew(preset) }, `+ Add here`),
          hideButton(key, text)),
        tableOf(mine.map(x => build(x.r))));
    }).filter(Boolean);
  };
  const draw = () => {
    const q = ui.search.toLowerCase();
    const shown = rows.filter(x => !q || x.text.includes(q));
    holder.className = by && shown.length ? '' : 'card';
    holder.replaceChildren(...(shown.length
      ? (by ? [...sectionsOf(shown).map(g => h('div', { class: 'card' }, g)), hiddenBar([...gone])].filter(Boolean) : [h('p', { class: 'count' }, type === 'topay' ? count(shown) : `${count(shown)} · ${total(shown)}`), tableOf(shown)])
      : [h('p', { class: 'empty' }, all.length ? 'Nothing matches your search.' : `No ${section.tab} yet. Press "+ Add ${section.one}".`)]));
  };
  const choices = [['', 'All together'], ...viewable.map(sp => [sp.name, `By ${viewName(sp)}`])];
  const views = viewable.length > 0 && h('span', { class: 'views', role: 'group', 'aria-label': 'View' }, choices.map(([value, text]) =>
    h('button', { type: 'button', class: (by ? by.name : '') === value ? 'chip on' : 'chip', 'aria-pressed': String((by ? by.name : '') === value),
      onclick: () => { ui.view = value; localStorage.setItem('view', value); render(); } }, text)));
  draw();
  return [h('div', { class: 'bar' },
    h('button', { class: 'primary', onclick: () => addNew() }, `+ Add ${section.one}`),
    views,
    arrange,
    h('input', { id: 'search', placeholder: 'Search', value: ui.search, oninput: e => { ui.search = e.target.value; draw(); } })),
    holder];
}

function eventView(event) {
  // Kits adds up what it shows.
  const s = event.id === KITS.id
    ? Calc.stats(['income', 'expense'].flatMap(t => entriesOf(KITS.id, t)).map(r => ({ ...r, eventId: KITS.id })), [KITS.id])
    : Calc.stats(S.records, [event.id]);
  const fixed = event.id === CLASSES.id || event.id === KITS.id; // cannot be renamed or deleted
  const first = sectionsFor(event.id)[0];
  const tools = h('div', { class: 'bar tools' },
    h('button', { class: 'push', onclick: () => editFields(event.id, ui.section === 'dashboard' ? first : ui.section) }, 'Your fields'),
    h('button', { onclick: () => editLabels() }, 'Edit labels'),
    event.id !== KITS.id && h('button', { onclick: () => openImport(event.id) }, 'Import'),
    h('button', { onclick: () => openExport([event.id], event.data.name) }, 'Export'),
    !fixed && h('button', { class: 'ghost', onclick: () => editEvent(event) }, 'Rename'),
    !fixed && h('button', { class: 'ghost danger', onclick: () => confirmBox(`Delete "${event.data.name}"?`, 'All its expenses, income and customers will be deleted on both laptops.', async () => { await window.api.remove(event.id); ui.tab = 'overview'; }) }, 'Delete'));
  const names = { dashboard: 'Dashboard', expense: 'Expenses', topay: 'To pay', income: 'Income', buyer: 'Kit buyers', student: 'Class students',
    ...(event.id === KITS.id ? { income: 'Sales', buyer: 'Buyers', expense: 'Costs' } : {}) };
  const placed = override(event.id, 'sections', '_order').names || [];
  const rank = k => placed.includes(k) ? placed.indexOf(k) : placed.length;
  const sections = ['dashboard', ...sectionsFor(event.id)].sort((a, b) => rank(a) - rank(b));
  const placeSections = parent => {
    const order = orderIn(parent);
    if (order.join() === sections.join()) return;
    window.api.put({ id: builtinId(event.id, 'sections', '_order'), type: 'field', eventId: event.id, data: { section: 'sections', builtin: '_order', names: order } })
      .then(refresh).catch(fail);
  };
  const bar = h('div', { class: 'bar' }, sections.map(k => {
    const handle = h('span', { class: 'handle', 'aria-hidden': 'true', title: 'Hold and drag to move' }, '\u283F');
    const chip = h('button', { class: 'chip' + (ui.section === k ? ' on' : ''), 'aria-label': names[k], onclick: () => { ui.section = k; ui.search = ''; render(); } }, handle, names[k]);
    return movable(chip, handle, () => k, placeSections, true);
  }));
  if (ui.section !== 'dashboard') return [tools, bar, ...listView(ui.section, event)];
  const sides = event.id === KITS.id ? ['Sales', 'Costs'] : ['Income', 'Expenses'];
  const versus = `${sides[0]} vs ${sides[1].toLowerCase()}`;
  // Each dropdown (a list of kits, say) can narrow the dashboard to one of its names, and is compared name by name.
  const groupDim = { id: 'group', data: { label: groupSpec().label }, names: groupNames(), of: r => r.data.group || '' };
  const added = [...new Map(['income', 'expense'].flatMap(t => customFields(event.id, t)).filter(f => f.data.kind === 'dropdown').map(f => [f.id, f])).values()]
    .map(f => ({ id: f.id, data: f.data, names: optionsOf(f), of: r => (r.data.custom || {})[f.id] || '' }));
  const dropdowns = [groupDim, ...added].filter(d => d.names.length);
  const picked = dropdowns.find(f => ui.pick && f.id === ui.pick.field && f.names.includes(ui.pick.value));
  const only = list => picked ? list.filter(r => picked.of(r) === ui.pick.value) : list;
  const seen = picked ? Calc.stats([...only(s.income), ...only(s.expenses)].map(r => ({ ...r, eventId: 'picked' })), ['picked']) : s;
  const choose = (text, pick, on) => h('button', { class: on ? 'chip small on' : 'chip small', 'aria-pressed': String(on), onclick: () => { ui.pick = pick; render(); } }, text);
  const filters = dropdowns.map(f => h('div', { class: 'bar' }, h('span', { class: 'hint' }, `${f.data.label}:`),
    choose('All', null, !picked), f.names.map(value => choose(value, { field: f.id, value }, picked === f && ui.pick.value === value))));
  if (!filters.length && event.id === KITS.id) {
    filters.push(h('p', { class: 'hint' }, 'To see one kit at a time, add your kit names under Groups in "Your fields".'));
  }
  const byName = f => ['', ...f.names].map(value => {
    const total = list => Math.round(list.filter(r => f.of(r) === value).reduce((t, r) => t + Calc.num(r.data.amount), 0) * 100) / 100;
    return [value || `No ${f.data.label.toLowerCase()}`, total(s.expenses), total(s.income)];
  }).filter(row => row[1] || row[2]).sort((a, b) => a[0].startsWith('No ') - b[0].startsWith('No '));
  return [tools, bar, ...filters, tiles(seen, false, sides),
    h('div', { class: 'cards' },
      chart(versus, seen.spent || seen.received ? [[picked ? ui.pick.value : 'Total', seen.spent, seen.received]] : [], true, '', sides),
      monthChart(seen, sides)),
    h('div', { class: 'cards' },
      !picked && dropdowns.map(f => chart(`${versus} by ${f.data.label}`, byName(f), true, '', sides,
        text => `${event.id}|${f.id === 'group' ? 'group' : 'c_' + f.id}|${text === `No ${f.data.label.toLowerCase()}` ? '' : text.toLowerCase()}`)))];
}

// A new version downloads by itself; this says how far it has got.
function renderUpdate() {
  const bar = $('#update');
  const u = S.update;
  bar.hidden = !u;
  if (!u) return;
  if (u.state === 'downloading') {
    bar.replaceChildren(h('span', {}, `Downloading update ${u.version}: ${u.percent}%`), h('progress', { max: 100, value: u.percent }),
      h('span', {}, 'You can keep working.'));
  } else if (u.state === 'ready') {
    bar.replaceChildren(h('span', {}, `Update ${u.version} is ready. It installs when you close the app.`),
      h('button', { class: 'primary small', onclick: restartToUpdate }, 'Restart now (about a minute)'));
  } else {
    bar.replaceChildren(h('span', {}, 'The update could not download. It will try again the next time the app is opened.'));
  }
}
const restartToUpdate = () => window.api.restartToUpdate(); // unsaved changes are asked about first

// ---------- notes ----------
// Sticky notes on a board, the same on every tab. Each is a record of its own and saves by itself.
const NOTE_COLORS = [['Yellow', '#fdf0a6'], ['Pink', '#ffd6e0'], ['Green', '#d3f2c2'], ['Blue', '#cfe6ff'], ['Orange', '#ffdfb8'], ['Purple', '#e6d9ff']];
const NOTE_WIDTH = 240;
const stickies = () => S.records.filter(r => r.type === 'field' && r.data.builtin === '_note').sort((a, b) => a.updatedAt - b.updatedAt); // last touched on top
const typed = {}; // text not saved yet, by note
let noteTimer;
let noteQueue = Promise.resolve(); // one change at a time, each seeing the one before
const noteJob = job => {
  const done = noteQueue.then(job).then(async () => { S = await window.api.state(); });
  noteQueue = done.catch(() => {});
  return done;
};
const saveNote = (id, patch = {}) => noteJob(async () => {
  const r = S.records.find(x => x.id === id);
  const text = typed[id];
  if (r) await window.api.put({ id, type: 'field', eventId: 'shared', data: { ...r.data, ...(text == null ? {} : { text }), ...patch } });
  if (typed[id] === text) delete typed[id]; // unless more was typed meanwhile
});
async function flushNotes() {
  clearTimeout(noteTimer);
  await Promise.all(Object.keys(typed).map(id => saveNote(id)));
  return true;
}

// The first place on a grid with no note near it.
function freeSpot() {
  const across = Math.max(1, Math.floor($('#view').clientWidth / (NOTE_WIDTH + 20)));
  for (let n = 0; ; n++) {
    const x = (n % across) * (NOTE_WIDTH + 20), y = Math.floor(n / across) * 230;
    if (!stickies().some(r => Math.abs(r.data.x - x) < 120 && Math.abs(r.data.y - y) < 110)) return { x, y };
  }
}
async function addNote() {
  const id = crypto.randomUUID();
  await noteJob(() => window.api.put({ id, type: 'field', eventId: 'shared', data: { builtin: '_note', text: '', color: NOTE_COLORS[0][1], ...freeSpot() } }));
  render();
  $('#note-' + id).focus();
}

function stickyNote(r) {
  const note = h('div', { class: 'sticky' });
  const place = (x, y) => {
    note.style.left = `min(${x}px, calc(100% - ${NOTE_WIDTH}px))`; // never off the side of a smaller screen
    note.style.top = y + 'px';
  };
  place(r.data.x, r.data.y);
  note.style.background = r.data.color;
  const change = patch => saveNote(r.id, patch).then(render).catch(fail);
  const move = (x, y) => change({ x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) });
  const handle = h('button', { type: 'button', class: 'handle', 'aria-label': 'Move note', title: 'Hold and drag to move', onkeydown: e => {
    const step = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key];
    if (!step) return;
    e.preventDefault();
    move(note.offsetLeft + step[0], note.offsetTop + step[1]);
  } }, '\u283F');
  const colors = h('span', { class: 'dots' }, NOTE_COLORS.map(([name, color]) => {
    const dot = h('button', { type: 'button', class: color === r.data.color ? 'on' : '', 'aria-label': name, title: name, onclick: () => change({ color }) });
    dot.style.background = color;
    return dot;
  }));
  const remove = h('button', { type: 'button', class: 'remove', 'aria-label': 'Delete note', title: 'Delete note', onclick: () => {
    if (remove.textContent !== 'Sure?') { remove.textContent = 'Sure?'; return; }
    delete typed[r.id];
    noteJob(() => window.api.remove(r.id)).then(render).catch(fail);
  } }, '\u00D7');
  const bar = h('div', { class: 'grab' }, handle, colors, remove);
  bar.addEventListener('pointerdown', e => {
    if (e.button !== 0 || (e.target !== handle && e.target.closest('button'))) return;
    const left = note.offsetLeft, top = note.offsetTop;
    const limit = note.parentElement.clientWidth - note.offsetWidth;
    let x = left, y = top;
    const drag = m => {
      x = Math.min(limit, Math.max(0, left + m.clientX - e.clientX));
      y = Math.max(0, top + m.clientY - e.clientY);
      place(x, y);
    };
    const drop = () => {
      dragged = null;
      bar.removeEventListener('pointermove', drag);
      if (x !== left || y !== top) move(x, y);
    };
    dragged = note; // entries arriving by sync wait until it is put down
    note.parentElement.append(note);
    bar.setPointerCapture(e.pointerId);
    bar.addEventListener('pointermove', drag);
    bar.addEventListener('lostpointercapture', drop, { once: true }); // however the drag ends
  });
  const text = h('textarea', { id: 'note-' + r.id, 'aria-label': 'Note', placeholder: 'Write here',
    oninput: () => { typed[r.id] = text.value; clearTimeout(noteTimer); noteTimer = setTimeout(() => flushNotes().catch(fail), 600); },
    onblur: () => flushNotes().catch(fail) });
  text.value = typed[r.id] ?? r.data.text;
  note.append(bar, text);
  return note;
}

function notesView() {
  const list = stickies();
  const board = h('div', { class: 'board' }, list.map(stickyNote));
  board.style.minHeight = Math.max(0, ...list.map(r => r.data.y + 280)) + 'px';
  return [h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => addNote().catch(fail) }, '+ Add note'),
    !list.length && h('span', { class: 'hint' }, 'No notes yet. Add one, then drag it anywhere.')), board];
}

// ---------- unsaved changes, asked about when the app is closed ----------
const unsavedPopup = () => {
  const form = $('#modal').open && $('#modal form');
  return form && form.save && boxValues(form) !== untouched ? form : null;
};
// Rows typed in and not saved, on any tab. Ones deleted meanwhile are not counted.
const unsavedRows = () => Object.keys(ui.drafts).map(id => {
  const at = ui.draftAt[id];
  const r = at && entriesOf(at.tab, at.type).find(x => x.id === id);
  return r ? { r, ...at } : null;
}).filter(Boolean);
function unsavedCount() {
  return unsavedRows().length + (unsavedPopup() ? 1 : 0);
}
// Saves them all. False if one cannot be saved; it is then left on screen.
async function saveAll() {
  const popup = unsavedPopup();
  if (popup && !await popup.save()) return false;
  for (const { r, tab, type } of unsavedRows()) {
    const specs = shape(tab, type, fieldList(tab, type));
    if (await editableRow(type, r.eventId, r, specs, []).commit()) continue;
    if ($('#modal').open) $('#modal').close();
    Object.assign(ui, { tab, section: type, search: '' });
    render();
    return false;
  }
  return true;
}

function renderStatus() {
  const { state } = S.status;
  $('#status').textContent = { off: 'Saved on this laptop (sync not set up)', syncing: 'Syncing…', synced: 'Synced', offline: 'Offline, saved on this laptop', error: 'Sync problem, see Settings' }[state];
}

// The box being typed in, so that a redraw (entries arriving by sync, say) can go back to it.
function typingAt() {
  const el = document.activeElement;
  if (!el || !$('#view').contains(el)) return null;
  const row = el.closest('tr[data-id]');
  if (!row && el.id !== 'search' && !el.id.startsWith('note-')) return null;
  const nth = row ? [...$('#view').querySelectorAll(`tr[data-id="${row.dataset.id}"]`)].indexOf(row) : 0;
  return { id: row && row.dataset.id, box: el.id, scroll: el.scrollTop, nth, label: el.getAttribute('aria-label'), start: el.selectionStart, end: el.selectionEnd };
}
function typeAgain(at) {
  if (!at) return;
  let el = at.box && $('#' + at.box);
  if (at.id) {
    const rows = $('#view').querySelectorAll(`tr[data-id="${at.id}"]`);
    const row = rows[at.nth] || rows[0];
    el = row && [...row.querySelectorAll('[aria-label]')].find(x => x.getAttribute('aria-label') === at.label);
  }
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollTop = at.scroll;
  if (typeof at.start === 'number') el.setSelectionRange(at.start, at.end);
}

function render() {
  const event = events().find(e => e.id === ui.tab);
  if (!event && ui.tab !== 'notes') ui.tab = 'overview';
  $('#notes-tab').className = ui.tab === 'notes' ? 'on' : '';
  const tab = (id, label) => h('button', { class: ui.tab === id ? 'on' : '', title: label, onclick: () => { ui.tab = id; ui.section = 'dashboard'; ui.search = ''; render(); } }, label);
  // The stalls' tabs can be dragged into another order.
  const placeStalls = async ids => {
    if (ids.join() === stalls().map(e => e.id).join()) return;
    await putList('shared', 'stalls', ids);
    await refresh();
  };
  const stallTab = e => {
    const handle = h('span', { class: 'handle', 'aria-hidden': 'true', title: 'Hold and drag to move' }, '\u283F');
    const button = tab(e.id, e.data.name);
    button.setAttribute('aria-label', e.data.name);
    button.prepend(handle);
    return movable(button, handle, () => e.id, nav => placeStalls(orderIn(nav)).catch(fail), true);
  };
  $('#tabs').replaceChildren(tab('overview', 'Overview'), tab(CLASSES.id, CLASSES.data.name), tab(KITS.id, KITS.data.name), ...stalls().map(stallTab),
    h('button', { onclick: () => editEvent() }, '+ New'));
  const at = typingAt();
  $('#view').replaceChildren(...(ui.tab === 'notes' ? notesView() : event ? eventView(event) : overview()).filter(Boolean));
  typeAgain(at);
  renderStatus();
  renderUpdate();
  $('#version').textContent = 'v' + S.version;
}

$('#settings').addEventListener('click', openSettings);
$('#notes-tab').addEventListener('click', () => { ui.tab = 'notes'; ui.search = ''; render(); });
// A redraw in the middle of a drag would lose what is being dragged, so it waits.
const arrived = () => dragged ? setTimeout(arrived, 500) : refresh();
window.api.onChanged(arrived);
window.api.onStatus(status => { S.status = status; renderStatus(); });
window.api.onUpdate(update => { S.update = update; renderUpdate(); });
refresh().then(() => {
  if (S.damaged) showDamaged();
  else if (!S.account) showWelcome();
});
