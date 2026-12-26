const { contextBridge, ipcRenderer } = require('electron');
const call = name => arg => ipcRenderer.invoke(name, arg);

contextBridge.exposeInMainWorld('api', {
  state: call('state'), put: call('put'), remove: call('remove'),
  signIn: call('signIn'), signOut: call('signOut'), syncNow: call('syncNow'),
  export: call('export'), chooseImport: call('chooseImport'), template: call('template'), backup: call('backup'), restore: call('restore'), versions: call('versions'), snapshot: call('snapshot'), rollback: call('rollback'), changeFolder: call('changeFolder'),
  onChanged: fn => ipcRenderer.on('changed', () => fn()),
  onStatus: fn => ipcRenderer.on('status', (_e, s) => fn(s)),
  restartToUpdate: call('restartToUpdate'), recover: call('recover'), startEmpty: call('startEmpty'),
  onUpdate: fn => ipcRenderer.on('update', (_e, u) => fn(u))
});
