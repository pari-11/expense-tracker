// Local data file. It is the primary copy; sync only mirrors it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'data.json');
    this.backupDir = path.join(dir, 'backups');
    fs.mkdirSync(this.backupDir, { recursive: true });
    this.data = { records: {}, cursor: null, projectId: null };
    if (fs.existsSync(this.file)) {
      try {
        this.data = { ...this.data, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
      } catch (e) {
        // Keep the unreadable file aside instead of overwriting it.
        fs.copyFileSync(this.file, this.file + '.damaged-' + Date.now());
        this.loadError = 'The data file could not be read. A copy was kept; restore a backup from Settings.';
      }
    }
    this.dailyBackup();
    this.saved = this.lastChange(); // what the latest version already holds
  }

  // The newest saved copy that has entries, offered when the data file cannot be read.
  latestCopy() {
    return this.versions().find(v => v.entries > 0) || null;
  }

  // Fill in from that copy. Times are kept, so anything newer on another laptop still wins.
  recover() {
    const copy = this.latestCopy();
    if (!copy) throw new Error('There is no saved copy to bring back.');
    this.merge(Object.values(this.read(copy.name)));
    for (const r of Object.values(this.data.records)) r.dirty = true;
    this.data.cursor = null;
    this.loadError = undefined;
    this.save();
  }

  // Switch to another folder. Entries already there are combined with these; newest edit wins.
  // The files in the old folder are left as they are.
  moveTo(dir) {
    if (path.resolve(dir).toLowerCase() === path.resolve(this.dir).toLowerCase()) return;
    const next = new Store(dir);
    if (next.loadError) throw new Error('That folder has a data file that cannot be read. Choose another folder.');
    const records = { ...next.data.records };
    for (const r of Object.values(this.data.records)) {
      if (!records[r.id] || records[r.id].updatedAt < r.updatedAt) records[r.id] = r;
    }
    for (const r of Object.values(records)) r.dirty = true;
    next.data = { records, cursor: null, projectId: this.data.projectId };
    next.save();
    Object.assign(this, { dir: next.dir, file: next.file, backupDir: next.backupDir, data: next.data, loadError: undefined });
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  dailyBackup() {
    if (!fs.existsSync(this.file) || this.loadError) return;
    const target = path.join(this.backupDir, `data-${new Date().toISOString().slice(0, 10)}.json`);
    if (!fs.existsSync(target)) fs.copyFileSync(this.file, target);
    const all = fs.readdirSync(this.backupDir).filter(f => f.startsWith('data-')).sort();
    for (const old of all.slice(0, Math.max(0, all.length - 30))) fs.unlinkSync(path.join(this.backupDir, old));
  }

  // Versions are whole copies of the data file: one a day, plus ones taken before anything big.
  snapshot(reason) {
    if (!fs.existsSync(this.file) || this.loadError) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(this.file, path.join(this.backupDir, `version-${stamp}-${reason}.json`));
    this.saved = this.lastChange();
    const all = fs.readdirSync(this.backupDir).filter(f => f.startsWith('version-')).sort();
    for (const old of all.slice(0, Math.max(0, all.length - 50))) fs.unlinkSync(path.join(this.backupDir, old));
  }

  lastChange() {
    return Object.values(this.data.records).reduce((max, r) => Math.max(max, r.updatedAt), 0);
  }

  autoSnapshot() {
    this.dailyBackup();
    if (this.lastChange() !== this.saved) this.snapshot('auto');
  }

  read(name) {
    return JSON.parse(fs.readFileSync(path.join(this.backupDir, name), 'utf8')).records;
  }

  // Newest first.
  versions() {
    const out = [];
    for (const name of fs.readdirSync(this.backupDir)) {
      const found = name.match(/^(?:data-(\d{4}-\d{2}-\d{2})|version-(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3}Z)-([a-z-]+))\.json$/);
      if (!found) continue;
      const [, day, hour, minute, second, ms, reason] = found;
      try {
        const entries = Object.values(this.read(name)).filter(r => !r.deleted && r.type !== 'field' && r.type !== 'label').length;
        out.push({ name, entries, reason: day ? 'daily' : reason, time: day || `${hour}:${minute}:${second}.${ms}` });
      } catch { /* an unreadable copy is not offered */ }
    }
    return out.sort((a, b) => b.time.localeCompare(a.time));
  }

  // Put everything back as it was in a version. Every change is stamped as new, so sync
  // carries it to the other laptops. The state before this is kept as a version too.
  rollback(name) {
    if (!this.versions().some(v => v.name === name)) throw new Error('That version is no longer there.');
    const then = this.read(name);
    this.snapshot('before-restore');
    const content = r => JSON.stringify([r.type, r.eventId, r.data]);
    let count = 0;
    for (const id of new Set([...Object.keys(this.data.records), ...Object.keys(then)])) {
      const now = this.data.records[id];
      const old = then[id] && !then[id].deleted ? then[id] : null;
      if (old && now && !now.deleted && content(now) === content(old)) continue;
      if (!old && (!now || now.deleted)) continue;
      this.data.records[id] = { ...(old || now), deleted: !old, dirty: true, updatedAt: this.stamp(id) };
      count++;
    }
    this.save();
    return count;
  }

  live() {
    return Object.values(this.data.records).filter(r => !r.deleted);
  }

  stamp(id) {
    const old = this.data.records[id];
    return Math.max(Date.now(), old ? old.updatedAt + 1 : 0);
  }

  put({ id, type, eventId, data }) {
    id = id || crypto.randomUUID();
    this.data.records[id] = { id, type, eventId: eventId || id, data, updatedAt: this.stamp(id), deleted: false, dirty: true };
    this.save();
    return id;
  }

  remove(id) {
    const rec = this.data.records[id];
    if (!rec) return;
    // Deleting an event also deletes everything inside it.
    const doomed = rec.type === 'event' ? this.live().filter(r => r.eventId === id && r.type !== 'label') : [rec]; // labels are shared by all tabs
    for (const r of doomed) Object.assign(r, { deleted: true, dirty: true, updatedAt: this.stamp(r.id) });
    this.save();
  }

  // Classes have their own tab. Entries made under a stall before that are moved into it.
  moveClasses() {
    const live = this.live();
    const students = new Set(live.filter(r => r.type === 'student').map(r => r.id));
    const belongs = r => r.type === 'student' || (r.type === 'field' && r.data.section === 'student') ||
      (r.type === 'income' && (students.has(r.data.personId) || (r.data.labels || []).includes('Class fee') || r.data.source === 'Class fee'));
    const moving = live.filter(r => r.eventId !== 'classes' && belongs(r));
    for (const r of moving) this.put({ ...r, eventId: 'classes' });
    return moving.length;
  }

  // Merge records from another laptop. The most recent edit wins.
  merge(incoming) {
    let changed = 0;
    for (const r of incoming) {
      const mine = this.data.records[r.id];
      if (mine && mine.updatedAt >= r.updatedAt) continue;
      this.data.records[r.id] = { ...r, dirty: false };
      changed++;
    }
    return changed;
  }

  // Bring back anything in a backup that is now missing or deleted. Never overwrites live entries.
  restore(backup) {
    if (!backup || typeof backup.records !== 'object') throw new Error('This is not a backup file from this app.');
    let count = 0;
    for (const r of Object.values(backup.records)) {
      if (!r || !r.id || !r.type || r.deleted) continue;
      const mine = this.data.records[r.id];
      if (mine && !mine.deleted) continue;
      this.data.records[r.id] = { ...r, updatedAt: this.stamp(r.id), deleted: false, dirty: true };
      count++;
    }
    this.save();
    return count;
  }
}

module.exports = Store;
