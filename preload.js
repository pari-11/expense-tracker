const { contextBridge, ipcRenderer } = require('electron');
const call = name => arg => ipcRenderer.invoke(name, arg);

contextBridge.exposeInMainWorld('api', {
  state: call('state'), put: call('put'), remove: call('remove'),
  signIn: call('signIn'), signOut: call('signOut'), syncNow: call('syncNow'),
  export: call('export'), backup: call('backup'), restore: call('restore'), changeFolder: call('changeFolder'),
  onChanged: fn => ipcRenderer.on('changed', () => fn()),
  onStatus: fn => ipcRenderer.on('status', (_e, s) => fn(s))
});
