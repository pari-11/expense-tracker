const { app, BrowserWindow, ipcMain, dialog, safeStorage, Menu, shell, nativeTheme } = require('electron');
const fs = require('fs');
const path = require('path');
const Store = require('./src/store');
const dataDir = require('./src/datadir');
const { Sync } = require('./src/sync');
const { autoUpdater } = require('electron-updater');
const { googleIdToken } = require('./src/google');
const { buildWorkbook, toCsv, toHtml } = require('./src/export');
const { readSheets, templateBook, EXTENSIONS } = require('./src/import');

// The settings folder keeps its first name, so renaming the app does not sign anyone out.
app.setPath('userData', process.env.TRACKER_DATA_DIR || path.join(app.getPath('appData'), 'stall-camp-tracker'));
if (!app.requestSingleInstanceLock()) app.quit();

let win, store, sync, timer;
let leaving = false, asking = false;

// Asks about typed but unsaved changes, as Word does. True when the window may close.
async function okToLeave() {
  if (asking) return false;
  asking = true;
  const page = code => win.webContents.executeJavaScript(code);
  try {
    await page('flushNotes()'); // notes save themselves; do the last of them now
    if (!await page('unsavedCount()')) return true;
    const answer = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Save', "Don't save", 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
      message: 'You have unsaved changes', detail: 'Do you want to save them before closing?'
    });
    if (answer === 2) return false;
    return answer === 1 || await page('saveAll()');
  } catch {
    return true; // a page that cannot answer must not keep the app open
  } finally {
    asking = false;
  }
}

function settingsFile() {
  const file = path.join(app.getPath('userData'), 'sync-settings.json');
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  return {
    get() {
      const s = read();
      if (s.token) {
        try { s.refreshToken = safeStorage.decryptString(Buffer.from(s.token, 'base64')); } catch { s.refreshToken = null; }
      }
      return s;
    },
    set(patch) {
      const s = { ...read(), ...patch };
      if ('refreshToken' in patch) {
        s.token = patch.refreshToken ? safeStorage.encryptString(patch.refreshToken).toString('base64') : null;
      }
      delete s.refreshToken;
      fs.writeFileSync(file, JSON.stringify(s));
    }
  };
}

// Prints a page to PDF in a hidden window. The temporary page holds real entries, so it is removed after.
async function writePdf(html, filePath) {
  const page = path.join(app.getPath('temp'), `tracker-print-${Date.now()}.html`);
  const printer = new BrowserWindow({ show: false, webPreferences: { javascript: false } });
  try {
    fs.writeFileSync(page, html);
    await printer.loadFile(page);
    fs.writeFileSync(filePath, await printer.webContents.printToPDF({ landscape: true, pageSize: 'A4', printBackground: true }));
  } finally {
    printer.destroy();
    fs.rmSync(page, { force: true });
  }
}

const send = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); };
const syncSoon = () => { clearTimeout(timer); timer = setTimeout(syncNow, 2000); };
async function syncNow() {
  if (store.loadError) return; // nothing is written until it is decided what to do with the damaged file
  const received = await sync.run();
  const moved = store.moveClasses(); // from a laptop still on the old version
  if (received || moved) send('changed');
}

app.whenReady().then(() => {
  const own = app.getPath('userData');
  const choice = path.join(own, 'data-folder.txt'); // the folder picked in Settings
  const startFolder = () => {
    // Tests point TRACKER_DATA_DIR at a temporary folder and must stay inside it.
    if (process.env.TRACKER_DATA_DIR) return own;
    if (!fs.existsSync(choice)) return dataDir(own);
    const picked = fs.readFileSync(choice, 'utf8').trim();
    if (fs.existsSync(picked)) return picked;
    const answer = dialog.showMessageBoxSync({
      type: 'warning', buttons: ['Close the app', 'Use the default folder'], defaultId: 0, cancelId: 0,
      message: 'Your data folder cannot be found', detail: picked + '\n\nIf it is on a pen drive, plug it in and open the app again.'
    });
    return answer === 1 ? dataDir(own) : null;
  };
  const folder = startFolder();
  if (!folder) return app.quit();
  store = new Store(folder);
  // The first run of a new version keeps a copy of the data as the old one left it.
  const lastRun = path.join(own, 'last-version.txt');
  if (!fs.existsSync(lastRun) || fs.readFileSync(lastRun, 'utf8') !== app.getVersion()) {
    store.snapshot('before-update');
    fs.writeFileSync(lastRun, app.getVersion());
  }
  store.moveClasses();
  setInterval(() => store.autoSnapshot(), 30 * 60000);
  const settings = settingsFile();
  sync = new Sync(store, settings, status => send('status', status));

  let update = null; // how far a newer version has got, shown across the top
  const setUpdate = next => { update = next; send('update', update); };
  const state = () => {
    const s = settings.get();
    const damaged = store.loadError ? { copy: store.latestCopy() } : null;
    return { records: store.live(), status: sync.status, account: s.refreshToken ? s.email : null, syncSetUp: !!(s.apiKey && s.clientId), damaged, dataDir: store.dir, version: app.getVersion(), update };
  };

  ipcMain.handle('state', state);
  ipcMain.handle('restartToUpdate', async () => {
    if (!await okToLeave()) return;
    leaving = true;
    autoUpdater.quitAndInstall(true, true); // no installer windows, then reopen
  });
  ipcMain.handle('recover', () => { store.recover(); syncSoon(); });
  ipcMain.handle('startEmpty', () => { store.loadError = undefined; });
  ipcMain.handle('put', (_e, rec) => { const id = store.put(rec); syncSoon(); return id; });
  ipcMain.handle('remove', (_e, id) => { store.remove(id); syncSoon(); });
  ipcMain.handle('signIn', async (_e, boxes) => {
    await sync.signIn(boxes, keys => googleIdToken({ ...keys, open: url => shell.openExternal(url) }));
    await syncNow();
  });
  ipcMain.handle('changeFolder', async () => {
    const { filePaths } = await dialog.showOpenDialog(win, {
      title: 'Choose where to store your data', defaultPath: store.dir, properties: ['openDirectory', 'createDirectory']
    });
    if (!filePaths.length) return null;
    let target = filePaths[0];
    // Keep our files together in their own folder.
    if (!fs.existsSync(path.join(target, 'data.json')) && path.basename(target) !== 'expense-tracker-data') {
      target = path.join(target, 'expense-tracker-data');
    }
    await sync.running;
    store.moveTo(target);
    fs.writeFileSync(choice, target);
    syncSoon();
    return target;
  });
  ipcMain.handle('signOut', () => sync.signOut());
  ipcMain.handle('syncNow', () => syncNow());

  const excel = { name: 'Excel', extensions: ['xlsx'] };
  const askWhere = async (name, filter) => (await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), `${String(name).replace(/[\\/:*?"<>|]/g, '-')}.${filter.extensions[0]}`),
    filters: [filter]
  })).filePath;

  ipcMain.handle('export', async (_e, { filter, name, format }) => {
    const type = { xlsx: excel, csv: { name: 'CSV', extensions: ['csv'] }, pdf: { name: 'PDF', extensions: ['pdf'] } }[format];
    const filePath = await askWhere(name, type);
    if (!filePath) return null;
    const book = await buildWorkbook(store.live(), filter);
    if (format === 'xlsx') await book.xlsx.writeFile(filePath);
    if (format === 'pdf') await writePdf(toHtml(book, name), filePath);
    if (format !== 'csv') return filePath;
    // A CSV holds one table, so each sheet gets its own file, in a new folder.
    const base = filePath.replace(/\.csv$/i, '');
    let folder = base;
    for (let n = 2; fs.existsSync(folder); n++) folder = `${base} (${n})`;
    fs.mkdirSync(folder);
    for (const sheet of toCsv(book)) fs.writeFileSync(path.join(folder, `${sheet.name}.csv`), sheet.text);
    return folder;
  });
  ipcMain.handle('chooseImport', async () => {
    const { filePaths } = await dialog.showOpenDialog(win, {
      title: 'Choose a spreadsheet to import', properties: ['openFile'], filters: [{ name: 'Excel and CSV', extensions: EXTENSIONS }]
    });
    if (!filePaths.length) return null;
    try {
      return readSheets(filePaths[0]);
    } catch {
      throw new Error('That file could not be read. Save it as .xlsx or .csv and try again.');
    }
  });
  ipcMain.handle('template', async () => {
    const filePath = await askWhere('TrackWise import template', excel);
    if (filePath) await templateBook().xlsx.writeFile(filePath);
    return filePath || null;
  });
  ipcMain.handle('versions', () => store.versions());
  ipcMain.handle('snapshot', (_e, reason) => store.snapshot(String(reason).replace(/[^a-z-]/g, '')));
  ipcMain.handle('rollback', async (_e, name) => {
    await syncNow(); // so the other laptops' latest work is in the copy taken first
    const count = store.rollback(name);
    syncSoon();
    return count;
  });
  ipcMain.handle('backup', async () => {
    const { filePath } = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('documents'), `tracker-backup-${new Date().toISOString().slice(0, 10)}.json`),
      filters: [{ name: 'Backup', extensions: ['json'] }]
    });
    if (!filePath) return null;
    fs.writeFileSync(filePath, JSON.stringify({ records: store.data.records }));
    return filePath;
  });
  ipcMain.handle('restore', async () => {
    const { filePaths } = await dialog.showOpenDialog(win, {
      defaultPath: store.backupDir, properties: ['openFile'], filters: [{ name: 'Backup', extensions: ['json'] }]
    });
    if (!filePaths.length) return null;
    const count = store.restore(JSON.parse(fs.readFileSync(filePaths[0], 'utf8')));
    syncSoon();
    return count;
  });

  Menu.setApplicationMenu(null);
  nativeTheme.themeSource = 'light'; // keeps the Windows title bar light
  win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 800, minHeight: 560, title: 'TrackWise', backgroundColor: '#f8f2e4',
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('close', async e => {
    if (leaving) return;
    e.preventDefault();
    if (await okToLeave()) { leaving = true; win.close(); }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.once('did-finish-load', syncNow);
  setInterval(syncNow, 60000);
  // Installed copies fetch a newer release in the background and install it when the app is closed.
  autoUpdater.on('update-available', info => setUpdate({ state: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', p => update && setUpdate({ ...update, percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', info => setUpdate({ state: 'ready', version: info.version }));
  autoUpdater.on('error', () => update && update.state === 'downloading' && setUpdate({ state: 'failed' }));
  if (app.isPackaged) autoUpdater.checkForUpdates().catch(() => {});
});

app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
