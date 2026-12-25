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
    const all = fs.readdirSync(this.backupDir).sort();
    for (const old of all.slice(0, Math.max(0, all.length - 30))) fs.unlinkSync(path.join(this.backupDir, old));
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
    const doomed = rec.type === 'event' ? this.live().filter(r => r.eventId === id) : [rec];
    for (const r of doomed) Object.assign(r, { deleted: true, dirty: true, updatedAt: this.stamp(r.id) });
    this.save();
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
