// Works out what an imported spreadsheet's sheets and columns are.
(function (root) {
  const clean = text => String(text).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '');

  // [field, the app's heading, other headings people use]
  const date = ['date', 'Date', 'dt day'];
  const label = ['label', 'Labels', 'label tags category activity'];
  const notes = ['notes', 'Notes', 'note remarks comment'];
  const group = ['group', 'Groups', 'group'];
  const person = (what, many) => [
    ['child', "Child's name", 'childname child studentname student name'],
    ['parent', "Parent's name", 'parentname parent guardian'],
    ['phone', 'Phone', 'phonenumber mobile mobilenumber mobileno phoneno contact contactnumber whatsapp'],
    ['age', 'Age', 'childsage childage'],
    ['payFor', what, `${clean(what)}name batch source`],
    ['payQty', many, `${clean(many)} numberofchildren noofchildren quantity qty`],
    ['payAmount', 'Amount paying', 'amountpaid amount fee fees total'],
    label, group, notes
  ];
  const FIELDS = {
    expense: [date, ['item', 'Item', 'itemname particulars description expense material'], ['quantity', 'Quantity', 'qty units nos'],
      ['rate', 'Rate', 'price unitprice priceperunit rateperunit cost'], ['amount', 'Amount', 'total totalamount amt'],
      ['paidBy', 'Paid by', ''], label, group, notes],
    income: [date, ['source', 'Source', 'kit class kitname classname product item'],
      ['payer', 'Who paid', 'paidby customer name receivedfrom'], ['quantity', 'Quantity', 'qty howmany children numberofchildren'],
      ['amount', 'Amount', 'total totalamount amt fee'], label, group, notes],
    buyer: person('Kit', 'How many'),
    student: person('Class', 'Children')
  };

  function sheetType(name, headers) {
    const n = clean(name);
    if (n.includes('summary')) return '';
    if (n.includes('expense')) return 'expense';
    if (n.includes('income') || n.includes('sales')) return 'income';
    if (n.includes('buyer') || n.includes('customer')) return 'buyer';
    if (n.includes('student') || n.includes('class')) return 'student';
    const heads = headers.map(clean);
    const has = words => words.split(' ').some(w => heads.includes(w));
    if (has('childsname childname parentsname parentname studentname')) return has('class children batch') ? 'student' : 'buyer';
    if (has('source whopaid receivedfrom')) return 'income';
    if (has('item itemname particulars description expense material')) return 'expense';
    return '';
  }

  // For each heading, the field it fills ('' to leave it out). Each field is used once.
  // hasIncome: a "Paid" total on people is left out, because the Income sheet already lists the payments.
  function guess(type, headers, { hasIncome = false, custom = [] } = {}) {
    const fields = [...(FIELDS[type] || []), ...custom.map(([key, text]) => [key, text, ''])];
    const taken = new Set();
    const out = headers.map(() => '');
    const match = test => headers.forEach((head, i) => {
      if (out[i] || !clean(head)) return;
      const found = fields.find(f => !taken.has(f[0]) && test(f, clean(head)));
      if (found) { out[i] = found[0]; taken.add(found[0]); }
    });
    match((f, head) => clean(f[1]) === head); // the app's own headings first
    match((f, head) => f[2].split(' ').includes(head) || (f[0] === 'payAmount' && head === 'paid' && !hasIncome));
    return out;
  }

  // '' for blank, null when it is not a number.
  function toNumber(text) {
    const t = String(text).replace(/₹|rs\.?|inr|,|\s|\/-/gi, '');
    if (t === '') return '';
    return Number.isFinite(Number(t)) ? String(Number(t)) : null;
  }

  // yyyy-mm-dd, or day/month/year. '' for blank, null when unreadable.
  function toDate(text) {
    const t = String(text).trim();
    if (!t) return '';
    let y, m, d;
    let found = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (found) [, y, m, d] = found;
    else if ((found = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) [, d, m, y] = found;
    else return null;
    if (y.length === 2) y = '20' + y;
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return !Number.isNaN(Date.parse(iso)) && new Date(iso).toISOString().slice(0, 10) === iso ? iso : null;
  }

  const api = { FIELDS, sheetType, guess, toNumber, toDate };
  if (typeof module !== 'undefined') module.exports = api;
  else root.ImportMap = api;
})(this);
