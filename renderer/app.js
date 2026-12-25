const $ = sel => document.querySelector(sel);
let S = { records: [], status: { state: 'off' }, account: null };
const ui = { tab: 'overview', section: 'dashboard', kind: 'All', from: '', to: '', search: '', drafts: {}, sort: localStorage.getItem('sort') || '' };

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
const stalls = () => S.records.filter(r => r.type === 'event').sort((a, b) => (a.data.created || 0) - (b.data.created || 0));
const events = () => [CLASSES, ...stalls()];
const sectionsFor = eventId => ['expense', 'income', eventId === CLASSES.id ? 'student' : 'buyer'];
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

// The labels on an entry. Older entries have a single data.label, a category or an activity: all labels now.
const labelsIn = r => [...new Set([...(r.data.labels || [r.data.label, r.data.category]),
  r.data.activity === 'Kits' ? 'Kit' : r.data.activity].filter(Boolean))];

// A label's colour is kept in a record of type "label". Labels without one use the usual blue.
const PLAIN = '#eef2fa';
const colorOf = (eventId, label) => (S.records.find(r => r.type === 'label' && r.eventId === eventId && r.data.label === label && r.data.color) || { data: {} }).data.color;

function paint(el, color) {
  if (!color) return el;
  const [red, green, blue] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  el.style.background = el.style.borderColor = color;
  el.style.color = red * 0.299 + green * 0.587 + blue * 0.114 > 150 ? '#1d2a44' : '#fff';
  return el;
}

// Several labels: a tag for each with a cross, and a "+" list to add another.
function labelBox(spec, value) {
  const store = h('input', { type: 'hidden', name: spec.name });
  store.value = value || '[]';
  const tags = h('span', { class: 'tags' });
  const pick = h('select', { name: 'labelPick', class: 'pick', 'aria-label': 'Add a label', title: 'Add a label. Make new ones with "Edit labels".' });
  const set = list => { store.value = JSON.stringify(list); draw(); store.dispatchEvent(new Event('input')); };
  const draw = () => {
    const list = JSON.parse(store.value);
    const rest = spec.options.filter(o => !list.includes(o));
    tags.replaceChildren(...list.map(l => paint(h('span', { class: 'tag' }, l,
      h('button', { type: 'button', 'aria-label': `Remove label ${l}`, onclick: () => set(list.filter(x => x !== l)) }, '×')), colorOf(spec.eventId, l))));
    pick.replaceChildren(h('option', { value: '' }, '+'), ...rest.map(o => h('option', { value: o }, o)));
    pick.disabled = !rest.length;
  };
  pick.addEventListener('change', () => { if (pick.value) set([...JSON.parse(store.value), pick.value]); });
  store.redraw = draw;
  draw();
  return h('div', { class: 'field' }, h('span', { class: 'caption' }, spec.label), tags, pick, store);
}

function input(spec, value) {
  if (spec.kind === 'labels') return labelBox(spec, value);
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
// "Kit sale" and "Class fee" say what sort of income it is, so they are labels, not sources.
const GENERIC = ['Kit sale', 'Class fee'];
const sources = eventId => [...new Set([
  ...S.records.filter(r => r.type === 'income' && r.data.source && !GENERIC.includes(r.data.source)).map(r => r.data.source)
])];
const isPerson = type => type === 'buyer' || type === 'student';
const paymentsOf = id => S.records.filter(r => r.type === 'income' && r.data.personId === id);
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
  const type = next.labels.includes('Kit sale') ? 'buyer' : next.labels.includes('Class fee') ? 'student' : null;
  if (name && !person && type) {
    const data = { child: name, parent: '', phone: '', age: '', notes: '', labels: [], custom: {}, added: Date.now() };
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
  labelSpec(eventId),
  { name: 'notes', label: 'Notes', kind: 'area' }
];
const personColumns = [["Child's name", r => r.data.child], ["Parent's name", r => r.data.parent], ['Phone', r => r.data.phone], ['Age', r => r.data.age, 'num']];
// A payment is labelled with its sort, then the person's labels and any added under Income.
const paymentLabels = (type, personLabels, current) => [...new Set([SECTIONS[type].what, ...personLabels, ...current])];
const cell = (column, r) => {
  const value = column[1](r) ?? '';
  return h('td', { class: column[2] || '' }, column[2] === 'tag' ? value.map(l => paint(h('span', { class: 'tag' }, l), colorOf(r.eventId, l))) : String(value));
};
const paidColumn = ['Paid', r => money(paid(r.id)), 'num'];
const labelled = eventId => S.records.filter(r => r.eventId === eventId && (r.type in SECTIONS || r.type === 'label') && labelsIn(r).length);
const labelsOf = eventId => [...new Set(labelled(eventId).flatMap(labelsIn))].sort((a, b) => a.localeCompare(b));
const labelSpec = eventId => ({ name: 'label', label: 'Labels', head: 'Labels', kind: 'labels', options: [...new Set(['Kit', 'General', ...labelsOf(eventId)])], eventId });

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
      labelSpec(eventId),
      { name: 'notes', label: 'Notes', kind: 'area' }
    ],
    columns: [['Date', r => niceDate(r.data.date)], ['Item', r => r.data.item], ['Paid by', r => r.data.paidBy], ['Amount', r => money(Calc.num(r.data.amount)), 'num']]
  },
  income: {
    tab: 'income', one: 'income',
    specs: eventId => [
      { name: 'date', label: 'Date', kind: 'date' },
      { name: 'source', label: 'Source (what it was, e.g. the kit or class name)', head: 'Source', required: true, suggest: sources(eventId) },
      { name: 'payer', label: "Who paid (child's or parent's name)", head: 'Who paid', kind: 'text' },
      { name: 'quantity', label: 'Quantity (kits, or number of children)', head: 'Quantity', kind: 'number' },
      { name: 'amount', label: 'Total amount (₹)', head: 'Amount', kind: 'number', required: true },
      labelSpec(eventId),
      { name: 'notes', label: 'Notes', kind: 'area' }
    ],
    columns: [['Date', r => niceDate(r.data.date)], ['Source', r => r.data.source], ['Who paid', r => personName(S.records.find(p => p.id === r.data.personId)) || r.data.payer], ['Qty', r => r.data.quantity, 'num'], ['Amount', r => money(Calc.num(r.data.amount)), 'num']]
  },
  buyer: {
    tab: 'kit buyers', one: 'kit buyer', what: 'Kit sale',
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
const ownPayment = id => S.records.find(r => r.type === 'income' && r.data.fromPerson && r.data.personId === id);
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
    : name === 'payQty' ? pay.quantity : name === 'payAmount' ? pay.amount : name === 'payFor' ? pay.source
    : name === 'payer' ? personName(S.records.find(p => p.id === data.personId)) || data.payer : data[name];
};
function readPayment(get) {
  const quantity = get('payQty') === '' ? '' : Number(get('payQty'));
  const amount = get('payAmount') === '' ? '' : Number(get('payAmount'));
  const what = get('payFor');
  if (what && amount === '') throw new Error('Enter the amount paying (0 if it was free).');
  return { quantity, amount, what };
}
async function savePayment(type, eventId, personId, personLabels, { quantity, amount, what }) {
  const old = ownPayment(personId);
  if (amount === '') {
    if (old) await window.api.remove(old.id);
    return;
  }
  const data = old ? old.data : { date: today(), notes: '', added: Date.now() };
  const { label, category, activity, ...rest } = data;
  const labels = paymentLabels(type, personLabels, labelsIn({ data }));
  const source = what || (GENERIC.includes(data.source) ? '' : data.source) || (type === 'buyer' ? 'Kit' : 'Class');
  await window.api.put({ id: old && old.id, type: 'income', eventId, data: { ...rest, source, personId, fromPerson: true, quantity, amount, labels } });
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
  next.added = rec ? added(rec) : Date.now();
  next.labels = [...new Set([...JSON.parse(get('label') || '[]'), get('newLabel')].filter(Boolean))];
  delete next.label;
  delete next.category;
  delete next.activity;
  if (isPerson(type) && !next.child && !next.parent) throw new Error("Enter the child's name or the parent's name.");
  for (const f of customFields(eventId, type)) next.custom[f.id] = get('c_' + f.id);
  if (type === 'income') await linkPayer(eventId, next);
  const payment = isPerson(type) && readPayment(get); // checked before anything is saved
  const id = await window.api.put({ id: rec && rec.id, type, eventId, data: next });
  if (payment) await savePayment(type, eventId, id, next.labels, payment);
}

const customSpecs = (eventId, type) => customFields(eventId, type).map(f => ({ name: 'c_' + f.id, label: f.data.label, kind: f.data.kind, custom: true }));

function editEntry(type, eventId, preset) {
  const start = entryValues({ date: today(), ...preset });
  const body = [
    ...SECTIONS[type].specs(eventId).flatMap(sp => sp.name === 'label'
      ? [input(sp, start('label')), input({ name: 'newLabel', label: 'Or type a new label' })]
      : [input(sp, start(sp.name))]),
    ...customSpecs(eventId, type).map(sp => input(sp)),
    ...(isPerson(type) ? paymentSpecs(type, eventId).map(sp => input(sp)) : [])
  ];
  const flags = type === 'expense' ? ['amountAuto', 'qtyAuto'].map(name => h('input', { type: 'hidden', name })) : [];
  openModal(`Add ${SECTIONS[type].one}`, [...body, ...flags], 'Save', form =>
    saveEntry(type, eventId, null, name => (form.elements.namedItem(name) || { value: '' }).value.trim()));
  const box = name => $('#modal').querySelector(`[name="${name}"]`);
  if (type === 'expense') autoAmount({ quantity: box('quantity'), rate: box('rate'), amount: box('amount'), amountAuto: box('amountAuto'), qtyAuto: box('qtyAuto') });
}

function editFields(eventId, type) {
  const rows = customFields(eventId, type).map(f => h('div', { class: 'bar' }, h('span', {}, `${f.data.label} (${f.data.kind})`),
    h('button', {
      type: 'button', class: 'small danger push',
      onclick: () => confirmBox('Delete field?', `"${f.data.label}" and what was typed in it will be hidden from this tab.`, async () => { await window.api.remove(f.id); })
    }, 'Delete')));
  const chooser = h('div', { class: 'bar' }, sectionsFor(eventId).map(t =>
    h('button', { type: 'button', class: 'chip small' + (t === type ? ' on' : ''), onclick: () => editFields(eventId, t) }, SECTIONS[t].tab)));
  openModal(`Your own fields: ${SECTIONS[type].tab}`, [
    chooser,
    ...rows,
    input({ name: 'label', label: 'New field name', required: true }),
    input({ name: 'kind', label: 'What goes in it', kind: 'select', options: [['text', 'Text'], ['number', 'Number'], ['date', 'Date']] })
  ], 'Add field', async form => {
    await window.api.put({ type: 'field', eventId, data: { section: type, label: form.elements.namedItem('label').value.trim(), kind: form.elements.namedItem('kind').value, created: Date.now() } });
  });
}

// Renaming changes every entry in this event that has the label; an empty box removes it.
// A label made here is its own record, so it can exist before any entry uses it.
function editLabels(eventId) {
  const labels = labelsOf(eventId);
  const starting = labels.map(l => colorOf(eventId, l) || PLAIN);
  const labelRow = (name, text, value, colorName, color) => h('div', { class: 'label-row' },
    input({ name, label: text }, value),
    h('input', { type: 'color', name: colorName, value: color, 'aria-label': 'Colour', title: 'Colour' }));
  const added = h('div');
  const addBox = () => {
    const box = labelRow('added', 'New label', '', 'addedColor', PLAIN);
    added.append(box);
    box.querySelector('input').focus();
  };
  openModal('Edit labels', [
    labels.length
      ? h('p', { class: 'hint' }, 'Change the text to rename a label, or the square to colour it. Clear a box to remove that label; the entries stay.')
      : h('p', {}, 'No labels yet.'),
    ...labels.map((l, i) => labelRow('l' + i, l, l, 'color' + i, starting[i])),
    added,
    h('button', { type: 'button', onclick: addBox }, '+ Add label')
  ], 'Save', async form => {
    const field = name => form.elements.namedItem(name).value.trim();
    const renamed = l => field('l' + labels.indexOf(l));
    const colorRecord = l => labelled(eventId).find(r => r.type === 'label' && r.data.label === l);
    for (const r of labelled(eventId)) {
      const before = labelsIn(r);
      const after = [...new Set(before.map(renamed).filter(Boolean))];
      if (after.join('\n') === before.join('\n')) continue;
      const { label, category, activity, ...rest } = r.data;
      if (r.type !== 'label') await window.api.put({ id: r.id, type: r.type, eventId, data: { ...rest, labels: after } });
      else if (after.length) await window.api.put({ id: r.id, type: r.type, eventId, data: { ...r.data, label: after[0] } });
      else await window.api.remove(r.id);
    }
    for (const [i, l] of labels.entries()) {
      const color = field('color' + i);
      if (!renamed(l) || color === starting[i]) continue;
      const old = colorRecord(l);
      await window.api.put({ id: old && old.id, type: 'label', eventId, data: { label: renamed(l), color } });
    }
    for (const box of added.children) {
      const [text, color] = box.querySelectorAll('input');
      const label = text.value.trim();
      if (label && !labels.includes(label)) await window.api.put({ type: 'label', eventId, data: color.value === PLAIN ? { label } : { label, color: color.value } });
    }
  });
}

function editEvent(rec) {
  const others = stalls();
  openModal(rec ? 'Edit event' : 'New stall or camp', [
    input({ name: 'name', label: 'Name', required: true }, rec && rec.data.name),
    input({ name: 'kind', label: 'Type', required: true }, rec && rec.data.kind),
    !rec && others.length > 0 && input({ name: 'copy', label: 'Copy your own fields from', kind: 'select', options: [['', 'Do not copy'], ...others.map(e => [e.id, e.data.name])] })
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

function tiles(s, dated) {
  return h('div', { class: 'tiles' },
    tile('Money in', money(s.received)),
    tile('Money out', money(s.spent), 'out'),
    tile(s.profit < 0 ? 'Cash loss' : 'Cash profit', money(Math.abs(s.profit)), tone(s.profit)));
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

// An expense with two labels counts under both.
const byLabel = list => Calc.groupBy(list.flatMap(r => (labelsIn(r).length ? labelsIn(r) : ['']).map(label => ({ data: { label, amount: r.data.amount } }))), 'label');

// Money in and out under each label, as [label, out, in].
function labelRows(s) {
  const out = new Map(byLabel(s.expenses));
  const inn = new Map(byLabel(s.income));
  return [...new Set([...out.keys(), ...inn.keys()])].map(k => [k, out.get(k) || 0, inn.get(k) || 0]);
}

const table = (heads, rows) => h('table', {},
  h('thead', {}, h('tr', {}, heads.map(([t, cls]) => h('th', { class: cls || '' }, t)))),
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
    const result = await runImport(eventId, chosen);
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

async function runImport(eventId, chosen) {
  await window.api.snapshot('before-import');
  const before = S.records;
  const added = new Set(); // customers this import created
  const result = { added: 0, repeats: 0, problems: [] };
  const order = ['buyer', 'student', 'expense', 'income']; // customers first, so payments can find them
  for (const { sheet, type, map } of [...chosen].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type))) {
    // A file this app exported names the stall on each row; take this one's rows if it has any.
    const at = sheet.headers.findIndex(x => same(x, 'Event'));
    const tabName = type === 'student' ? CLASSES.data.name : (events().find(e => e.id === eventId) || CLASSES).data.name;
    const mine = at >= 0 && sheet.rows.some(r => same(r.cells[at], tabName));
    for (const { line, cells } of sheet.rows) {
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
  const list = events().filter(e => ui.kind === 'All' || e.data.kind === ui.kind);
  const ids = list.map(e => e.id);
  const dated = !!(ui.from || ui.to);
  const s = Calc.stats(S.records, ids, ui.from, ui.to);
  const date = key => h('input', { type: 'date', value: ui[key], onchange: e => { ui[key] = e.target.value; render(); } });
  const bar = h('div', { class: 'bar' },
    ['All', ...new Set(events().map(e => e.data.kind))].map(k => h('button', { class: 'chip' + (ui.kind === k ? ' on' : ''), onclick: () => { ui.kind = k; render(); } }, k)),
    'From', date('from'), 'to', date('to'),
    dated && h('button', { onclick: () => { ui.from = ui.to = ''; render(); } }, 'Clear dates'),
    h('button', { class: 'push', onclick: () => openExport(ids, `Overview ${ui.kind} ${today()}`, ui.from, ui.to) }, 'Export'));
  if (!stalls().length && !S.records.some(r => r.eventId === CLASSES.id)) {
    return [h('div', { class: 'card' }, h('h2', {}, 'Start by adding a stall or camp'),
      h('p', {}, 'Each one gets its own tab with expenses, income and customers.'),
      h('button', { class: 'primary', onclick: () => editEvent() }, '+ New stall or camp'))];
  }
  const rows = list.map(e => ({ e, s: Calc.stats(S.records, [e.id], ui.from, ui.to) }));
  return [bar, tiles(s, dated),
    h('div', { class: 'cards' },
      chart('By event', rows.map(x => [x.e.data.name, x.s.spent, x.s.received]), true),
      chart('Spending by label', byLabel(s.expenses))),
    h('div', { class: 'card' }, h('h2', {}, 'Events compared'), table(
      [['Event'], ['Type'], ['Money in', 'num'], ['Money out', 'num'], ['Cash profit', 'num']],
      rows.map(x => h('tr', {}, h('td', {}, x.e.data.name), h('td', {}, x.e.data.kind),
        [x.s.received, x.s.spent].map(v => h('td', { class: 'num' }, money(v))),
        h('td', { class: 'num ' + tone(x.s.profit) }, money(x.s.profit)))))),
    ...everyone(ids)];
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
    if (changed.length) ui.drafts[r.id] = Object.fromEntries(changed.map(n => [n, controls[n].value]));
    else delete ui.drafts[r.id];
    saveButton.style.visibility = changed.length ? 'visible' : 'hidden';
  };
  const commit = async () => {
    try {
      await saveEntry(type, eventId, r, get);
      delete ui.drafts[r.id];
      await refresh();
    } catch (e) { fail(e); }
  };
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
  main.splice(2, 0, ...main.splice(main.findIndex(sp => sp.name === 'label'), 1));
  const hidden = specs.filter(sp => UNDER_MORE.includes(sp.name));
  words.push(...hidden.map(sp => String(start(sp.name) ?? ''))); // Search looks under "More" too
  const cells = main.map(sp => {
    const { box, el } = boxFor(sp);
    return h('td', { class: 'edit ' + (sp.name === 'label' ? 'label' : sp.kind || 'text') }, sp.kind === 'labels' ? box : el);
  });
  if (type === 'expense') {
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
      form => saveEntry(type, eventId, r, name => form.elements.namedItem(name) ? form.elements.namedItem(name).value.trim() : stored(name)))
  }, 'More');
  const row = h('tr', {}, cells, extras.map(c => cell(c, r)),
    h('td', { class: 'num' }, saveButton, ' ', moreButton || null, ' ',
      h('button', { class: 'small ghost danger', onclick: () => confirmBox('Delete this entry?', 'It will be removed from both laptops after they sync.', () => window.api.remove(r.id)) }, 'Delete')));
  mark();
  return { row, main, text: [...words, ...extras.map(c => c[1](r))].join('\n').toLowerCase() };
}

// Which part of Income an entry belongs in. Its labels decide first.
function incomeKind(r) {
  if (r.eventId === CLASSES.id) return 'classes';
  const person = S.records.find(p => p.id === r.data.personId);
  return labelsIn(r).includes('Kit sale') || (person && person.type === 'buyer') ? 'kits' : 'other';
}
const INCOME_PARTS = [['kits', 'Kits'], ['classes', 'Classes'], ['other', 'Other']];

// Ways to arrange a list. "added" is when the entry was first made, which editing does not change.
const added = r => r.data.added || r.updatedAt;
const byText = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' });
// Entries without a date go last, whichever way round.
const byDate = way => (a, b) => (!a.data.date - !b.data.date) || way * byText(a.data.date, b.data.date);
function sortsFor(type) {
  const amount = r => isPerson(type) ? paid(r.id) : Calc.num(r.data.amount);
  const name = r => isPerson(type) ? personName(r) : type === 'expense' ? r.data.item : r.data.source;
  return [
    ...(isPerson(type) ? [] : [['date-new', 'Date: newest first', byDate(-1)], ['date-old', 'Date: oldest first', byDate(1)]]),
    ['added-new', 'Latest added first', (a, b) => added(b) - added(a)],
    ['added-old', 'Oldest added first', (a, b) => added(a) - added(b)],
    ['amount-high', 'Amount: high to low', (a, b) => amount(b) - amount(a)],
    ['amount-low', 'Amount: low to high', (a, b) => amount(a) - amount(b)],
    ['name', 'Name: A to Z', (a, b) => byText(name(a), name(b))]
  ];
}

function listView(type, event) {
  const section = SECTIONS[type];
  const sorts = sortsFor(type);
  const [sortKey, , compare] = sorts.find(x => x[0] === ui.sort) || sorts[0];
  const all = S.records.filter(r => r.type === type && r.eventId === event.id)
    .sort((a, b) => compare(a, b) || added(b) - added(a));
  const arrange = h('select', { class: 'push', 'aria-label': 'Arrange by', title: 'Arrange by', onchange: e => { ui.sort = e.target.value; localStorage.setItem('sort', ui.sort); render(); } },
    sorts.map(([value, text]) => h('option', { value }, text)));
  arrange.value = sortKey;
  const own = section.specs(event.id);
  const specs = [
    ...own.filter(sp => sp.name !== 'label' && sp.name !== 'notes'),
    ...customSpecs(event.id, type),
    ...(isPerson(type) ? paymentSpecs(type, event.id) : []),
    ...own.filter(sp => sp.name === 'label' || sp.name === 'notes')
  ];
  // Worked-out numbers, which cannot be typed over.
  const extras = isPerson(type) && all.some(r => paid(r.id) !== Calc.num((ownPayment(r.id) || { data: {} }).data.amount)) ? [['Total paid', paidColumn[1], 'num']] : [];
  const holder = h('div', { class: type === 'income' ? '' : 'card' });
  const rows = all.map(r => {
    const part = type === 'income' ? incomeKind(r) : null;
    const columns = part === 'classes' ? specs.map(sp => sp.name === 'quantity' ? { ...sp, head: 'Children' } : sp) : specs;
    return { ...editableRow(type, event.id, r, columns, extras), part, amount: Calc.num(r.data.amount) };
  });
  const tableOf = list => table([...list[0].main.map(sp => [sp.head || sp.label.split(' (')[0], `col-${sp.name}${sp.kind === 'number' ? ' num' : ''}`]), ...extras.map(c => [c[0], c[2]]), ['']], list.map(x => x.row));
  const draw = () => {
    const q = ui.search.toLowerCase();
    const shown = rows.filter(x => !q || x.text.includes(q));
    if (type !== 'income') {
      holder.replaceChildren(shown.length
        ? tableOf(shown)
        : h('p', { class: 'empty' }, all.length ? 'Nothing matches your search.' : `No ${section.tab} yet. Press "+ Add ${section.one}".`));
      return;
    }
    holder.replaceChildren(...INCOME_PARTS.map(([part, title]) => {
      const list = shown.filter(x => x.part === part);
      if (part !== (event.id === CLASSES.id ? 'classes' : 'kits') && !list.length) return null;
      return h('div', { class: 'card part' },
        h('div', { class: 'bar' }, h('h2', {}, `${title}: ${money(list.reduce((sum, x) => sum + x.amount, 0))}`)),
        list.length ? tableOf(list) : h('p', { class: 'empty' }, q ? 'Nothing matches your search.' : 'Nothing here yet.'));
    }).filter(Boolean));
  };
  draw();
  return [h('div', { class: 'bar' },
    h('button', { class: 'primary', onclick: () => editEntry(type, event.id, type === 'income' && event.id === CLASSES.id ? { labels: ['Class fee'] } : {}) }, `+ Add ${section.one}`),
    arrange,
    h('input', { id: 'search', placeholder: 'Search', value: ui.search, oninput: e => { ui.search = e.target.value; draw(); } })),
    holder];
}

function eventView(event) {
  const s = Calc.stats(S.records, [event.id]);
  const fixed = event.id === CLASSES.id; // cannot be renamed or deleted
  const tools = h('div', { class: 'bar tools' },
    h('button', { class: 'push', onclick: () => editFields(event.id, ui.section === 'dashboard' ? 'expense' : ui.section) }, 'Your own fields'),
    h('button', { onclick: () => editLabels(event.id) }, 'Edit labels'),
    h('button', { onclick: () => openImport(event.id) }, 'Import'),
    h('button', { onclick: () => openExport([event.id], event.data.name) }, 'Export'),
    !fixed && h('button', { class: 'ghost', onclick: () => editEvent(event) }, 'Rename'),
    !fixed && h('button', { class: 'ghost danger', onclick: () => confirmBox(`Delete "${event.data.name}"?`, 'All its expenses, income and customers will be deleted on both laptops.', async () => { await window.api.remove(event.id); ui.tab = 'overview'; }) }, 'Delete'));
  const names = { dashboard: 'Dashboard', expense: 'Expenses', income: 'Income', buyer: 'Kit buyers', student: 'Class students' };
  const bar = h('div', { class: 'bar' },
    ['dashboard', ...sectionsFor(event.id)].map(k =>
      h('button', { class: 'chip' + (ui.section === k ? ' on' : ''), onclick: () => { ui.section = k; ui.search = ''; render(); } }, names[k])));
  if (ui.section !== 'dashboard') return [tools, bar, ...listView(ui.section, event)];
  return [tools, bar, tiles(s),
    h('div', { class: 'cards' },
      chart('By label', labelRows(s), true))];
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
