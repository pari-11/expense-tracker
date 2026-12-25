// Totals shared by the screens and the Excel export.
(function (root) {
  const num = v => Number(v) || 0;
  const sum = (list, fn) => Math.round(list.reduce((t, x) => t + fn(x), 0) * 100) / 100;

  function inRange(rec, from, to) {
    const d = rec.data.date || '';
    return (!from || d >= from) && (!to || d <= to);
  }

  function kitStats(records, kit) {
    const sold = sum(records.filter(r => r.type === 'income' && r.data.kitId === kit.id), r => num(r.data.quantity));
    const left = Math.max(0, num(kit.data.built) - sold);
    return { sold, left, stockValue: Math.round(left * num(kit.data.cost) * 100) / 100 };
  }

  function stats(records, eventIds, from, to) {
    const ids = new Set(eventIds);
    const mine = records.filter(r => ids.has(r.eventId));
    const expenses = mine.filter(r => r.type === 'expense' && inRange(r, from, to));
    const income = mine.filter(r => r.type === 'income' && inRange(r, from, to));
    const kits = mine.filter(r => r.type === 'kit');
    const spent = sum(expenses, r => num(r.data.amount));
    const received = sum(income, r => num(r.data.amount));
    const stockValue = sum(kits, k => kitStats(mine, k).stockValue);
    const profit = Math.round((received - spent) * 100) / 100;
    return { expenses, income, kits, spent, received, profit, stockValue, profitWithStock: Math.round((profit + stockValue) * 100) / 100 };
  }

  function groupBy(list, key) {
    const out = new Map();
    for (const r of list) {
      const k = (r.data[key] || '').trim() || 'Not set';
      out.set(k, Math.round(((out.get(k) || 0) + num(r.data.amount)) * 100) / 100);
    }
    return [...out].sort((a, b) => b[1] - a[1]);
  }

  const api = { stats, kitStats, groupBy, num };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Calc = api;
})(this);
