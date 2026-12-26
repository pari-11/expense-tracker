// Totals shared by the screens and the Excel export.
(function (root) {
  const num = v => Number(v) || 0;
  const sum = (list, fn) => Math.round(list.reduce((t, x) => t + fn(x), 0) * 100) / 100;

  function inRange(rec, from, to) {
    const d = rec.data.date || '';
    // With a date filter on, an entry without a date cannot be placed, so it is left out.
    if ((from || to) && !d) return false;
    return (!from || d >= from) && (!to || d <= to);
  }

  function stats(records, eventIds, from, to) {
    const ids = new Set(eventIds);
    const mine = records.filter(r => ids.has(r.eventId));
    const expenses = mine.filter(r => r.type === 'expense' && inRange(r, from, to));
    const income = mine.filter(r => r.type === 'income' && inRange(r, from, to));
    const spent = sum(expenses, r => num(r.data.amount));
    const received = sum(income, r => num(r.data.amount));
    const profit = Math.round((received - spent) * 100) / 100;
    return { expenses, income, spent, received, profit };
  }

  function groupBy(list, key) {
    const out = new Map();
    for (const r of list) {
      const k = (r.data[key] || '').trim() || 'Not set';
      out.set(k, Math.round(((out.get(k) || 0) + num(r.data.amount)) * 100) / 100);
    }
    return [...out].sort((a, b) => b[1] - a[1]);
  }

  // Money in and out for each month, oldest first, as { month: 'yyyy-mm', in, out }. Quiet months
  // in between are kept, so the gaps show. Entries without a date are only counted.
  function monthly(income, expenses) {
    const found = new Map();
    let undated = 0;
    for (const [list, side] of [[income, 'in'], [expenses, 'out']]) {
      for (const r of list) {
        const month = (r.data.date || '').slice(0, 7);
        if (!month) { undated++; continue; }
        if (!found.has(month)) found.set(month, { in: 0, out: 0 });
        found.get(month)[side] = Math.round((found.get(month)[side] + num(r.data.amount)) * 100) / 100;
      }
    }
    const months = [];
    const keys = [...found.keys()].sort();
    for (let month = keys[0]; month && month <= keys[keys.length - 1];) {
      months.push({ month, ...(found.get(month) || { in: 0, out: 0 }) });
      const [y, m] = month.split('-').map(Number);
      month = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
    }
    return { months, undated };
  }

  const api = { stats, monthly, groupBy, num };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Calc = api;
})(this);
