const { app, BrowserWindow, ipcMain, dialog, safeStorage, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const Store = require('./src/store');
const { Sync } = require('./src/sync');
const { buildWorkbook } = require('./src/export');

if (process.env.TRACKER_DATA_DIR) app.setPath('userData', process.env.TRACKER_DATA_DIR);
if (!app.requestSingleInstanceLock()) app.quit();

let win, store, sync, timer;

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

const send = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); };
const syncSoon = () => { clearTimeout(timer); timer = setTimeout(syncNow, 2000); };
async function syncNow() {
  if (await sync.run()) send('changed');
}

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'));
  const settings = settingsFile();
  sync = new Sync(store, settings, status => send('status', status));

  const state = () => {
    const s = settings.get();
    return { records: store.live(), status: sync.status, account: s.refreshToken ? s.email : null, loadError: store.loadError || null };
  };

  ipcMain.handle('state', state);
  ipcMain.handle('put', (_e, rec) => { const id = store.put(rec); syncSoon(); return id; });
  ipcMain.handle('remove', (_e, id) => { store.remove(id); syncSoon(); });
  ipcMain.handle('signIn', async (_e, { config, email, password }) => {
    await sync.signIn(config, email, password);
    await syncNow();
  });
  ipcMain.handle('signOut', () => sync.signOut());
  ipcMain.handle('syncNow', () => syncNow());

  ipcMain.handle('export', async (_e, { filter, name }) => {
    const safe = String(name).replace(/[\\/:*?"<>|]/g, '-');
    const { filePath } = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('documents'), `${safe}.xlsx`),
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    });
    if (!filePath) return null;
    await (await buildWorkbook(store.live(), filter)).xlsx.writeFile(filePath);
    return filePath;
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
  win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 800, minHeight: 560, title: 'Stall & Camp Tracker', backgroundColor: '#f7f7f5',
    webPreferences: { preload: path.join(__dirname, 'preload.js') }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.once('did-finish-load', syncNow);
  setInterval(syncNow, 60000);
});

app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
