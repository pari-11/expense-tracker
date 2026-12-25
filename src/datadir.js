// Entries and backups go on D: when the laptop has one, otherwise in the app's own folder.
const fs = require('fs');
const path = require('path');

function dataDir(fallback, preferred = 'D:\\expense-tracker-data') {
  try {
    fs.mkdirSync(preferred, { recursive: true });
  } catch {
    return fallback;
  }
  // First run after the move: copy what was saved in the old place. The old files are left there.
  const old = path.join(fallback, 'data.json');
  const next = path.join(preferred, 'data.json');
  if (!fs.existsSync(next) && fs.existsSync(old)) fs.copyFileSync(old, next);
  return preferred;
}

module.exports = dataDir;
