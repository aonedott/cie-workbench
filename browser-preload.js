'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// the chrome around the embedded page. it can steer the view and nothing else.
contextBridge.exposeInMainWorld('paperBrowser', {
  go: u => ipcRenderer.send('pb:go', String(u || '')),
  nav: what => ipcRenderer.send('pb:nav', String(what)),
  importFolder: () => ipcRenderer.send('pb:folder'),
  onState: fn => ipcRenderer.on('pb:state', (e, s) => fn(s))
});
