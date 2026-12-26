'use strict';
const { app, BrowserWindow, ipcMain, Menu, shell, dialog, protocol, net, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const url = require('url');
const paperBrowser = require('./paperbrowser');
const fetcher = require('./fetcher');

const APP_DIR = path.join(__dirname, 'app');
const isDev = !app.isPackaged;

/* Everything is served from one app:// origin rather than file://, so every
   window shares the same localStorage and IndexedDB. Pop out a drawing and it
   is still looking at the same library as the main window. */
protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
}]);

function serveApp(){
  protocol.handle('app', request => {
    const u = new URL(request.url);
    let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    if (!rel || rel === 'index.html') rel = 'index.html';
    const file = path.normalize(path.join(APP_DIR, rel));
    if (!file.startsWith(APP_DIR)) return new Response('no', { status: 403 });
    return net.fetch(url.pathToFileURL(file).toString());
  });
}

// Windows groups taskbar buttons by this id.  Without an explicit one a
// portable build is run from a randomly named temp folder, so the shell has
// nothing stable to group the panel windows under.
if (process.platform === 'win32') app.setAppUserModelId('app.cieworkbench');

let mainWindow = null;
const panels = new Map();          // panel key -> BrowserWindow

function baseOptions(){
  return {
    backgroundColor: '#E6E6E6',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true
    }
  };
}

function createMainWindow(){
  mainWindow = new BrowserWindow(Object.assign(baseOptions(), {
    width: 1440,
    height: 940,
    minWidth: 900,
    minHeight: 620,
    show: false,
    title: 'CIE Workbench'
  }));
  mainWindow.loadURL('app://app/index.html');
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
    panels.forEach(w => { if (!w.isDestroyed()) w.close(); });
    panels.clear();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/.test(target)) shell.openExternal(target);
    return { action: 'deny' };
  });
}

/* ---- panels that live on the real desktop ---- */
// never drop a window somewhere you cannot reach it
function onScreen(x, y, size){
  const { screen } = require('electron');
  const area = screen.getDisplayNearestPoint({ x: x + 40, y: y + 20 }).workArea;
  const w = size.width || 400, h = size.height || 300;
  return [
    Math.max(area.x - Math.round(w / 3), Math.min(x, area.x + area.width - 60)),
    Math.max(area.y, Math.min(y, area.y + area.height - 40))
  ];
}
function openPanel(spec){
  const key = spec.kind + ':' + spec.id;
  const existing = panels.get(key);
  if (existing && !existing.isDestroyed()){
    existing.show();
    existing.focus();
    return key;
  }
  const place = {};
  if (typeof spec.x === 'number' && typeof spec.y === 'number'){
    const [px, py] = onScreen(Math.round(spec.x), Math.round(spec.y),
      { width: spec.width || 520, height: spec.height || 420 });
    place.x = px;
    place.y = py;
  }
  const win = new BrowserWindow(Object.assign(baseOptions(), place, {
    width: Math.max(260, Math.round(spec.width || 520)),
    height: Math.max(180, Math.round(spec.height || 420)),
    minWidth: 240,
    minHeight: 160,
    title: spec.title || 'CIE Workbench',
    show: false,
    parent: null,                 // free of the main window, so it can go anywhere
    alwaysOnTop: !!spec.onTop
  }));
  win.loadURL('app://app/index.html#panel=' + encodeURIComponent(key));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    panels.delete(key);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('panel-closed', key);
  });
  panels.set(key, win);
  return key;
}

ipcMain.handle('panel:open', (e, spec) => openPanel(spec || {}));
ipcMain.handle('panel:close', (e, key) => {
  const w = panels.get(key);
  if (w && !w.isDestroyed()) w.close();
  return true;
});
ipcMain.handle('panel:list', () => Array.from(panels.keys()));
// while you keep dragging, the torn off window follows the pointer
ipcMain.on('panel:move', (e, key, x, y) => {
  const w = panels.get(key);
  if (!w || w.isDestroyed()) return;
  w.setPosition(...onScreen(Math.round(x), Math.round(y), w.getBounds()));
});
// where this window's content sits on the screen, so the page can turn a
// pointer position into screen coordinates without trusting screenX
ipcMain.handle('panel:origin', e => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || w.isDestroyed()) return { x: 0, y: 0 };
  const b = w.getContentBounds();
  return { x: b.x, y: b.y };
});
ipcMain.handle('panel:focus', (e, key) => {
  const w = panels.get(key);
  if (w && !w.isDestroyed()){ w.show(); w.focus(); }
  return true;
});
ipcMain.handle('panel:onTop', (e, key, on) => {
  const w = panels.get(key) || BrowserWindow.fromWebContents(e.sender);
  if (w && !w.isDestroyed()) w.setAlwaysOnTop(!!on);
  return true;
});
ipcMain.handle('panel:title', (e, title) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w && !w.isDestroyed()) w.setTitle(String(title || 'CIE Workbench'));
  return true;
});
// a panel telling the main window what changed, and the other way round
ipcMain.on('panel:say', (e, key, message) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('panel-said', key, message);
});
ipcMain.on('panel:tell', (e, key, message) => {
  const w = panels.get(key);
  if (w && !w.isDestroyed()) w.webContents.send('panel-told', message);
});

ipcMain.handle('app:saveFile', async (e, name, data) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const res = await dialog.showSaveDialog(win, { defaultPath: name });
  if (res.canceled || !res.filePath) return false;
  const buf = typeof data === 'string' && /^data:/.test(data)
    ? Buffer.from(data.split(',')[1], 'base64')
    : Buffer.from(String(data), 'utf8');
  fs.writeFileSync(res.filePath, buf);
  return res.filePath;
});

paperBrowser.wire(() => mainWindow);
ipcMain.handle('app:browsePapers', (e, u) => { paperBrowser.openBrowser(mainWindow, u); return true; });
ipcMain.handle('app:importFolder', e => { paperBrowser.importFolder(mainWindow); return true; });

// fetch one paper by its address, no web page in the way
ipcMain.handle('app:fetchPaper', async (e, url, referer) => {
  const r = await fetcher.get(url, referer);
  if (!r.ok) return { ok: false, reason: r.reason };
  return { ok: true, data: r.data };
});
// raise the little verify window on the site so the check can be ticked once
ipcMain.handle('app:verifyHuman', (e, url) => { paperBrowser.openBrowser(mainWindow, url); return true; });
// the check has been dealt with: put the little window away again
ipcMain.handle('app:verifyDone', () => { paperBrowser.closeBrowser(); return true; });
// the OS draws the window frame and the dropdown popups, so it has to be told
// which way the app's own light/dark switch was set
ipcMain.on('app:theme', (e, mode) => {
  nativeTheme.themeSource = (mode === 'light' || mode === 'dark') ? mode : 'system';
});

function buildMenu(){
  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'Import a paper…', accelerator: 'CmdOrCtrl+I',
          click: () => mainWindow && mainWindow.webContents.send('menu', 'import') },
        { label: 'Find papers on the web…', accelerator: 'CmdOrCtrl+Shift+F',
          click: () => paperBrowser.openBrowser(mainWindow) },
        { label: 'Import a folder of papers…',
          click: () => paperBrowser.importFolder(mainWindow) },
        { type: 'separator' },
        { label: 'Print the paper…', accelerator: 'CmdOrCtrl+P',
          click: () => { const w = BrowserWindow.getFocusedWindow(); if (w) w.webContents.print({}); } },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }
      ]
    },
    {
      label: 'Run',
      submenu: [
        { label: 'Run', accelerator: 'CmdOrCtrl+Return',
          click: () => mainWindow && mainWindow.webContents.send('menu', 'run') },
        { label: 'Check the syntax', accelerator: 'CmdOrCtrl+K',
          click: () => mainWindow && mainWindow.webContents.send('menu', 'check') }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { label: 'New text box', accelerator: 'CmdOrCtrl+Alt+B',
          click: () => mainWindow && mainWindow.webContents.send('menu', 'note') },
        { label: 'New drawing', accelerator: 'CmdOrCtrl+Alt+D',
          click: () => mainWindow && mainWindow.webContents.send('menu', 'draw') },
        { label: 'New calculator', accelerator: 'CmdOrCtrl+Alt+K',
          click: () => mainWindow && mainWindow.webContents.send('menu', 'calc') },
        { type: 'separator' },
        { role: 'minimize' }, { role: 'zoom' }, { role: 'togglefullscreen' },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'reload' },
        ...(isDev ? [{ role: 'toggleDevTools' }] : [])
      ]
    },
    {
      label: 'Help',
      submenu: [
        { label: 'Pseudocode syntax reference',
          click: () => mainWindow && mainWindow.webContents.send('menu', 'syntax') },
        { label: 'Cheat sheet on the desktop',
          click: () => mainWindow && mainWindow.webContents.send('menu', 'cheat') },
        { type: 'separator' },
        { label: 'About', click: () => {
            dialog.showMessageBox({
              type: 'info',
              title: 'CIE Workbench',
              message: 'CIE Workbench ' + app.getVersion(),
              detail: 'A workbench for Cambridge 9618 pseudocode: run it, translate it to Python or C++, ' +
                      'and work through past papers you import.\n\nEverything is stored on this computer.'
            });
          } }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const single = app.requestSingleInstanceLock();
if (!single) app.quit();
else {
  app.on('second-instance', () => {
    if (mainWindow){ if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  app.whenReady().then(() => {
    serveApp();
    buildMenu();
    createMainWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
