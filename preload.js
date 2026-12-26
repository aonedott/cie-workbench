'use strict';
const { contextBridge, ipcRenderer } = require('electron');

/* The page checks for window.desktop. When it is missing the very same file
   runs as an ordinary web page in a browser, which is how the standalone
   HTML build works. */
contextBridge.exposeInMainWorld('desktop', {
  version: process.versions.electron,
  platform: process.platform,

  // open a panel as a real window on the desktop
  openPanel: spec => ipcRenderer.invoke('panel:open', spec),
  closePanel: key => ipcRenderer.invoke('panel:close', key),
  listPanels: () => ipcRenderer.invoke('panel:list'),
  movePanel: (key, x, y) => ipcRenderer.send('panel:move', key, x, y),
  focusPanel: key => ipcRenderer.invoke('panel:focus', key),
  windowOrigin: () => ipcRenderer.invoke('panel:origin'),
  setOnTop: (key, on) => ipcRenderer.invoke('panel:onTop', key, on),
  setTitle: title => ipcRenderer.invoke('panel:title', title),

  // talking between the main window and a panel
  say: (key, message) => ipcRenderer.send('panel:say', key, message),
  tell: (key, message) => ipcRenderer.send('panel:tell', key, message),
  onPanelSaid: fn => ipcRenderer.on('panel-said', (e, key, message) => fn(key, message)),
  onPanelTold: fn => ipcRenderer.on('panel-told', (e, message) => fn(message)),
  onPanelClosed: fn => ipcRenderer.on('panel-closed', (e, key) => fn(key)),
  onMenu: fn => ipcRenderer.on('menu', (e, what) => fn(what)),

  saveFile: (name, data) => ipcRenderer.invoke('app:saveFile', name, data),

  // the paper browser and bulk import
  browsePapers: u => ipcRenderer.invoke('app:browsePapers', u),
  importFolder: () => ipcRenderer.invoke('app:importFolder'),
  fetchPaper: (url, referer) => ipcRenderer.invoke('app:fetchPaper', url, referer),
  verifyHuman: url => ipcRenderer.invoke('app:verifyHuman', url),
  verifyDone: () => ipcRenderer.invoke('app:verifyDone'),
  setTheme: mode => ipcRenderer.send('app:theme', mode),
  onImportFile: fn => ipcRenderer.on('import-file', (e, f) => fn(f)),
  onImportNote: fn => ipcRenderer.on('import-note', (e, t) => fn(t))
});
