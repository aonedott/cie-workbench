'use strict';
/* The paper browser: a real browsing view inside the app.
   Whatever PDF you download in it is handed straight to the importer, so no
   save dialog and nothing left lying in Downloads. When a site puts up a
   "prove you are a person" check, the window shrinks to show just that check
   and nothing else of the page. */
const { BrowserWindow, WebContentsView, session, ipcMain, dialog, app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const CHROME_H = 132;          // toolbar, quick links, note and status strip
const PARTITION = 'persist:papers';

let win = null;                 // the browser window
let view = null;                // the page inside it
let owner = null;               // the app window that receives the papers
let verifying = false;
let normalBounds = null;
let probe = null;

function say(state){
  if (win && !win.isDestroyed()) win.webContents.send('pb:state', state);
}
function hostOf(u){
  try { return new URL(u).host; } catch(e){ return ''; }
}
function layout(){
  if (!win || win.isDestroyed() || !view) return;
  const [w, h] = win.getContentSize();
  if (verifying) return;        // verify mode positions the view itself
  view.setBounds({ x: 0, y: CHROME_H, width: w, height: Math.max(80, h - CHROME_H) });
}

/* ---- the human check, on its own ---- */
const CHALLENGE_JS = `(() => {
  const sel = [
    'iframe[src*="challenges.cloudflare.com"]',
    'iframe[title*="Cloudflare"]',
    'iframe[title*="challenge"]',
    'iframe[src*="recaptcha/api2/anchor"]',
    'iframe[src*="hcaptcha.com"]',
    '.cf-turnstile', '#challenge-stage', '#turnstile-wrapper'
  ];
  for (const s of sel){
    const el = document.querySelector(s);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 20) continue;
    return { found: true, x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY),
             w: Math.round(r.width), h: Math.round(r.height) };
  }
  const t = (document.title || '').toLowerCase();
  if (/just a moment|attention required|checking your browser|verify you are human/.test(t))
    return { found: true, x: 0, y: 0, w: 0, h: 0 };
  return { found: false };
})()`;

function enterVerify(box, host){
  if (!win || win.isDestroyed() || verifying) return;
  verifying = true;
  normalBounds = win.getBounds();
  const pad = 18;
  const bw = Math.max(320, Math.min(520, (box.w || 320) + pad * 2));
  const bh = Math.max(120, Math.min(360, (box.h || 90) + pad * 2));
  const headH = 52;
  win.setResizable(false);
  win.setContentSize(bw, bh + headH);
  win.center();
  win.setAlwaysOnTop(true);
  say({ verify: true, host: host });
  // slide the page so only the check shows through the little window
  const [w, h] = win.getContentSize();
  view.setBounds({
    x: pad - (box.x || 0),
    y: headH + pad - (box.y || 0),
    width: Math.max(w + (box.x || 0), 1200),
    height: Math.max(h + (box.y || 0), 900)
  });
}
function leaveVerify(){
  if (!win || win.isDestroyed() || !verifying) return;
  verifying = false;
  win.setAlwaysOnTop(false);
  win.setResizable(true);
  if (normalBounds) win.setBounds(normalBounds);
  say({ verify: false });
  layout();
}
function watchForChallenge(){
  clearInterval(probe);
  probe = setInterval(async () => {
    if (!view || !win || win.isDestroyed()) return clearInterval(probe);
    let r = null;
    try { r = await view.webContents.executeJavaScript(CHALLENGE_JS, true); } catch(e){ return; }
    if (r && r.found && !verifying) enterVerify(r, hostOf(view.webContents.getURL()));
    else if ((!r || !r.found) && verifying) leaveVerify();
  }, 700);
}

/* ---- downloads land in the app instead of on disk ---- */
function wireDownloads(sess, onFile){
  sess.on('will-download', (event, item) => {
    const name = item.getFilename() || 'paper.pdf';
    const tmp = path.join(os.tmpdir(), 'pr-' + Date.now() + '-' + name.replace(/[^\w.\-]/g, '_'));
    item.setSavePath(tmp);
    say({ status: 'Downloading ' + name + '…', busy: true });
    item.on('updated', (e, state) => {
      if (state === 'progressing' && item.getTotalBytes()){
        const pct = Math.round(100 * item.getReceivedBytes() / item.getTotalBytes());
        say({ status: 'Downloading ' + name + '  ' + pct + '%', busy: true });
      }
    });
    item.once('done', (e, state) => {
      if (state !== 'completed'){
        say({ status: 'That download did not finish.', busy: false });
        return;
      }
      try {
        const data = fs.readFileSync(tmp);
        fs.unlink(tmp, () => {});
        onFile(name, data);
        say({ status: 'Imported ' + name + '. Keep browsing for more.', busy: false });
      } catch(err){
        say({ status: 'Could not read that file: ' + err.message, busy: false });
      }
    });
  });
}

function sendToApp(name, buf){
  if (!owner || owner.isDestroyed()) return;
  owner.webContents.send('import-file', { name: name, data: buf });
  if (!owner.isMinimized()) owner.showInactive();
}

/* ---- a folder of PDFs in one go ---- */
async function importFolder(from){
  const res = await dialog.showOpenDialog(from || win, {
    title: 'Pick a folder of past papers',
    properties: ['openDirectory']
  });
  if (res.canceled || !res.filePaths[0]) return;
  const dir = res.filePaths[0];
  let files = [];
  const walk = (d, depth) => {
    if (depth > 2) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })){
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/\.(pdf|txt|json|md)$/i.test(e.name)) files.push(full);
    }
  };
  try { walk(dir, 0); } catch(e){ say({ status: 'Could not read that folder.', busy: false }); return; }
  files = files.slice(0, 60);
  if (!files.length){
    say({ status: 'No papers in that folder.', busy: false });
    if (owner && !owner.isDestroyed()) owner.webContents.send('import-note', 'There were no PDFs in that folder.');
    return;
  }
  for (let i = 0; i < files.length; i++){
    const f = files[i];
    say({ status: 'Importing ' + (i + 1) + ' of ' + files.length + ': ' + path.basename(f), busy: true });
    try { sendToApp(path.basename(f), fs.readFileSync(f)); } catch(e){}
    await new Promise(r => setTimeout(r, 900));   // let each one parse before the next
  }
  say({ status: 'Imported ' + files.length + ' files.', busy: false });
}

function openBrowser(from, startUrl){
  owner = from || owner;
  if (win && !win.isDestroyed()){
    win.show();
    win.focus();
    if (startUrl) view.webContents.loadURL(startUrl);
    return;
  }
  win = new BrowserWindow({
    width: 1100, height: 820, minWidth: 520, minHeight: 420,
    title: 'Find papers',
    backgroundColor: '#F3F3F3',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'browser-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false
    }
  });
  win.loadFile(path.join(__dirname, 'browser.html'));
  win.setMenu(null);

  const sess = session.fromPartition(PARTITION);
  wireDownloads(sess, sendToApp);

  view = new WebContentsView({
    webPreferences: {
      session: sess,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,                 // the open web stays well away from the app
      webSecurity: true,
      preload: undefined
    }
  });
  win.contentView.addChildView(view);
  layout();
  win.on('resize', layout);

  const wc = view.webContents;
  wc.setWindowOpenHandler(({ url }) => {      // links that want a new tab open here
    wc.loadURL(url);
    return { action: 'deny' };
  });
  const push = () => say({
    url: wc.getURL(), canBack: wc.navigationHistory.canGoBack(),
    canFwd: wc.navigationHistory.canGoForward()
  });
  wc.on('did-start-loading', () => say({ status: 'Loading…', busy: true }));
  wc.on('did-stop-loading', () => { push(); say({ status: wc.getTitle() || 'Ready.', busy: false }); });
  wc.on('did-navigate', push);
  wc.on('did-navigate-in-page', push);
  wc.on('page-title-updated', (e, t) => say({ status: t }));

  win.on('closed', () => { clearInterval(probe); win = null; view = null; verifying = false; });
  wc.loadURL(startUrl ||
    'https://pastpapers.papacambridge.com/papers/caie/as-and-a-level-computer-science-9618-2025');
  watchForChallenge();
}

function wire(getOwner){
  ipcMain.handle('pb:open', (e, url) => { openBrowser(getOwner(), url); return true; });
  ipcMain.handle('pb:folder', e => { importFolder(BrowserWindow.fromWebContents(e.sender)); return true; });
  ipcMain.on('pb:go', (e, u) => {
    if (!view) return;
    let target = String(u || '').trim();
    if (!target) return;
    if (!/^https?:\/\//i.test(target)){
      target = /^[\w-]+(\.[\w-]+)+([\/?#]|$)/.test(target)
        ? 'https://' + target
        : 'https://duckduckgo.com/?q=' + encodeURIComponent(target + ' 9618 past paper pdf');
    }
    view.webContents.loadURL(target);
  });
  ipcMain.on('pb:nav', (e, what) => {
    if (!view) return;
    const h = view.webContents.navigationHistory;
    if (what === 'back' && h.canGoBack()) h.goBack();
    else if (what === 'forward' && h.canGoForward()) h.goForward();
    else if (what === 'reload') view.webContents.reload();
  });
  ipcMain.on('pb:folder', e => importFolder(BrowserWindow.fromWebContents(e.sender)));
}

function closeBrowser(){
  if (win && !win.isDestroyed()) win.close();
}

module.exports = { wire, openBrowser, importFolder, closeBrowser };
