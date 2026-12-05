// GreenRank Browser: a Chromium browser (Electron) that measures every page's carbon footprint
// and ships with a search engine that ranks results by relevance + carbon.
const { app, BrowserWindow, WebContentsView, ipcMain, Menu, protocol, net, session, clipboard, shell, nativeTheme } = require('electron');
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');
// Load keys from a git-ignored .env file next to the app (see .env.example). Real env vars win.
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
} catch {}
const { search } = require('./lib/search');
const { co2Grams, grade, carbonScore, greenCheck, estimateWeight } = require('./lib/carbon');

const TOP = 112;                       // height of tab strip + toolbar + bookmarks bar
const HOME = 'greenrank://newtab/';
protocol.registerSchemesAsPrivileged([{ scheme: 'greenrank', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// ---------- Persistent store (JSON files in the user data folder) ----------
const store = {};
function load(name, def) { try { store[name] = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), name + '.json'), 'utf8')); } catch { store[name] = def; } }
const timers = {};
function save(name) { clearTimeout(timers[name]); timers[name] = setTimeout(() => fs.writeFile(path.join(app.getPath('userData'), name + '.json'), JSON.stringify(store[name]), () => {}), 400); }

// ---------- Window and tabs ----------
let win, tabs = [], activeId = null, nextId = 1, closed = [], sessionGrams = 0;
const tab = id => tabs.find(t => t.id === id);
const active = () => tab(activeId);

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 640, minHeight: 420, title: 'GreenRank',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1b1b' : '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'preload-chrome.js'), contextIsolation: true, sandbox: true }
  });
  win.loadFile(path.join(__dirname, 'chrome', 'index.html'));
  win.on('resize', layout);
  win.webContents.once('did-finish-load', () => { newTab(HOME); push(); });
}

function layout() {
  if (!win) return;
  const { width, height } = win.getContentBounds();
  for (const t of tabs) {
    t.view.setBounds({ x: 0, y: TOP, width, height: Math.max(0, height - TOP) });
    t.view.setVisible(t.id === activeId);
  }
}

function newTab(url = HOME, activate = true) {
  const view = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-internal.js'), contextIsolation: true, sandbox: true } });
  const t = { id: nextId++, view, wc: view.webContents, url, title: 'New tab', favicon: null, loading: true,
    bytes: 0, requests: 0, host: null, green: null, hostedBy: null, findText: '' };
  tabs.push(t);
  win.contentView.addChildView(view);
  wire(t);
  view.webContents.loadURL(url);
  if (activate) activate_(t.id); else layout();
  push();
  return t;
}

function activate_(id) { activeId = id; layout(); const t = active(); if (t) t.wc.focus(); push(); }

function closeTab(id) {
  const i = tabs.findIndex(t => t.id === id); if (i < 0) return;
  const t = tabs[i];
  if (!t.url.startsWith('greenrank:')) closed.push(t.url);
  commitCarbon(t);
  win.contentView.removeChildView(t.view);
  try { t.wc.debugger.detach(); } catch {}
  t.wc.close();
  tabs.splice(i, 1);
  if (!tabs.length) return newTab(HOME);
  if (activeId === id) activate_(tabs[Math.min(i, tabs.length - 1)].id); else push();
}

// Live carbon measurement for a tab: count real bytes over the network with the DevTools protocol.
function measure(t) {
  try {
    t.wc.debugger.attach('1.3');
    t.wc.debugger.sendCommand('Network.enable').catch(() => {});
    t.wc.debugger.on('message', (_e, method, p) => {
      if (method === 'Network.loadingFinished') { t.bytes += p.encodedDataLength || 0; t.requests++; pushSoon(); }
      else if (method === 'Network.webSocketFrameReceived') { t.bytes += (p.response?.payloadData || '').length; pushSoon(); }
    });
  } catch (e) { console.warn('debugger attach failed', e.message); }
}
function tabCarbon(t) {
  if (!t.host) return null;
  const grams = co2Grams(t.bytes, t.green === true);
  return { bytes: t.bytes, requests: t.requests, grams, grade: grade(grams), green: t.green, hostedBy: t.hostedBy, host: t.host };
}
// When a page is left, add its footprint to the session total and remember the measurement for search ranking.
function commitCarbon(t) {
  const c = tabCarbon(t);
  if (!c || !t.bytes) return;
  sessionGrams += c.grams;
  store.measured[t.host] = { bytes: Math.round(((store.measured[t.host]?.bytes ?? t.bytes) + t.bytes) / 2), at: Date.now() };
  save('measured');
  const h = store.history.find(x => x.url === t.url);
  if (h) { h.grams = c.grams; h.grade = c.grade; save('history'); }
}

function wire(t) {
  const wc = t.wc;
  measure(t);
  wc.setWindowOpenHandler(({ url }) => { newTab(url, true); return { action: 'deny' }; });
  wc.on('did-start-navigation', (e, url, inPlace, mainFrame) => {
    const isMain = e.isMainFrame ?? mainFrame, same = e.isSameDocument ?? inPlace;
    if (!isMain || same) return;
    commitCarbon(t);
    t.bytes = 0; t.requests = 0; t.url = url;
    try { const u = new URL(url); t.host = /^https?:$/.test(u.protocol) ? u.hostname : null; } catch { t.host = null; }
    t.green = null; t.hostedBy = null; t.favicon = null;
    const host = t.host;
    if (host) greenCheck(host).then(g => { if (t.host === host) { t.green = g.green; t.hostedBy = g.hostedBy; push(); } });
    push();
  });
  wc.on('did-navigate', (_e, url) => { t.url = url; addHistory(t); push(); });
  wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) { t.url = url; addHistory(t); push(); } });
  wc.on('page-title-updated', (_e, title) => { t.title = title; const h = store.history[0]; if (h && h.url === t.url) { h.title = title; save('history'); } push(); });
  wc.on('page-favicon-updated', (_e, icons) => { t.favicon = icons[0] || null; push(); });
  wc.on('did-start-loading', () => { t.loading = true; push(); });
  wc.on('did-stop-loading', () => { t.loading = false; push(); });
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => { if (isMain && code !== -3) { t.title = 'Could not load ' + url; push(); } });
  wc.on('found-in-page', (_e, r) => win.webContents.send('found', r));
  wc.on('context-menu', (_e, p) => contextMenu(t, p));
}

function addHistory(t) {
  if (t.url.startsWith('greenrank://history') || t.url.startsWith('greenrank://bookmarks')) return;
  if (t.url.startsWith('greenrank://newtab') && !t.url.includes('q=')) return;
  store.history.unshift({ url: t.url, title: t.title || t.url, at: Date.now() });
  if (store.history.length > 5000) store.history.length = 5000;
  save('history');
}

function contextMenu(t, p) {
  const items = [];
  if (p.linkURL) items.push({ label: 'Open link in new tab', click: () => newTab(p.linkURL, false) },
    { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
  if (p.selectionText) items.push({ label: `Search GreenRank for "${p.selectionText.slice(0, 30)}"`, click: () => newTab(HOME + '?q=' + encodeURIComponent(p.selectionText)) },
    { role: 'copy' }, { type: 'separator' });
  if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' });
  items.push({ label: 'Back', enabled: t.wc.navigationHistory.canGoBack(), click: () => t.wc.navigationHistory.goBack() },
    { label: 'Forward', enabled: t.wc.navigationHistory.canGoForward(), click: () => t.wc.navigationHistory.goForward() },
    { label: 'Reload', click: () => t.wc.reload() }, { type: 'separator' },
    { label: 'Inspect', click: () => t.wc.inspectElement(p.x, p.y) });
  Menu.buildFromTemplate(items).popup({ window: win });
}

// ---------- State pushed to the browser chrome ----------
let pushTimer = null;
function pushSoon() { if (!pushTimer) pushTimer = setTimeout(() => { pushTimer = null; push(); }, 250); }
function push() {
  if (!win || win.isDestroyed()) return;
  const a = active();
  const nav = a && a.wc.navigationHistory;
  win.webContents.send('state', {
    tabs: tabs.map(t => ({ id: t.id, title: t.title, url: t.url, favicon: t.favicon, loading: t.loading, grade: tabCarbon(t)?.grade || null })),
    activeId,
    active: a ? { url: a.url, canBack: nav.canGoBack(), canFwd: nav.canGoForward(), loading: a.loading, zoom: a.wc.getZoomLevel(),
      carbon: tabCarbon(a), bookmarked: store.bookmarks.some(b => b.url === a.url) } : null,
    bookmarks: store.bookmarks, lite: store.settings.lite,
    sessionGrams: sessionGrams + tabs.reduce((s, t) => s + (tabCarbon(t)?.grams || 0), 0)
  });
}

// ---------- Actions from the chrome UI ----------
function toUrl(input) {
  const s = input.trim();
  if (!s) return HOME;
  if (/^(https?|greenrank|file):/i.test(s)) return s;
  if (/^localhost(:\d+)?(\/|$)/.test(s)) return 'http://' + s;
  if (!/\s/.test(s) && /^[^/]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(s)) return 'https://' + s;
  return HOME + '?q=' + encodeURIComponent(s);
}
function toggleBookmark(t = active()) {
  if (!t) return;
  const i = store.bookmarks.findIndex(b => b.url === t.url);
  if (i >= 0) store.bookmarks.splice(i, 1); else store.bookmarks.push({ url: t.url, title: t.title || t.url, favicon: t.favicon });
  save('bookmarks'); push();
}
function setLite(on) { store.settings.lite = on; save('settings'); active()?.wc.reload(); push(); }

const actions = {
  navigate: ({ input }) => active()?.wc.loadURL(toUrl(input)),
  newTab: ({ url }) => newTab(url || HOME),
  close: ({ id }) => closeTab(id ?? activeId),
  activate: ({ id }) => activate_(id),
  back: () => active()?.wc.navigationHistory.goBack(),
  forward: () => active()?.wc.navigationHistory.goForward(),
  reload: () => active()?.wc.reload(),
  stop: () => active()?.wc.stop(),
  home: () => active()?.wc.loadURL(HOME),
  bookmark: () => toggleBookmark(),
  removeBookmark: ({ url }) => { store.bookmarks = store.bookmarks.filter(b => b.url !== url); save('bookmarks'); push(); },
  open: ({ url, newTab: nt }) => nt ? newTab(url) : active()?.wc.loadURL(url),
  lite: ({ on }) => setLite(!!on),
  find: ({ text, forward = true, findNext = false }) => { const t = active(); if (!t) return; if (text) t.wc.findInPage(text, { forward, findNext }); else t.wc.stopFindInPage('clearSelection'); },
  stopFind: () => active()?.wc.stopFindInPage('clearSelection'),
  focusPage: () => active()?.wc.focus(),
  menu: () => appMenuPopup(),
  moveTab: ({ id, to }) => { const i = tabs.findIndex(t => t.id === id); if (i < 0) return; const [t] = tabs.splice(i, 1); tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, t); push(); }
};
ipcMain.on('act', (e, msg) => { if (e.sender === win?.webContents && actions[msg?.type]) actions[msg.type](msg); });

// ---------- API for internal greenrank:// pages only ----------
const internal = e => { try { return new URL(e.senderFrame.url).protocol === 'greenrank:'; } catch { return false; } };
function guard(fn) { return (e, ...a) => { if (!internal(e)) throw new Error('not allowed'); return fn(e, ...a); }; }
ipcMain.handle('gr:search', guard(async (_e, q) => search(String(q).slice(0, 200), process.env.BRAVE_API_KEY || store.settings.braveKey || '')));
ipcMain.handle('gr:carbon', guard(async (_e, u) => {
  const url = new URL(u), host = url.hostname;
  const g = await greenCheck(host);
  const m = store.measured[host];
  let bytes = m?.bytes, how = 'measured';
  if (bytes == null) { bytes = await estimateWeight(url.href).catch(() => null); how = 'estimated'; }
  if (bytes == null) return { ok: false, ...g };
  const grams = co2Grams(bytes, g.green === true);
  return { ok: true, bytes, grams, grade: grade(grams), score: carbonScore(grams), how, ...g };
}));
ipcMain.handle('gr:history', guard(() => store.history));
ipcMain.handle('gr:clearHistory', guard(() => { store.history = []; save('history'); return true; }));
ipcMain.handle('gr:deleteHistory', guard((_e, at) => { store.history = store.history.filter(h => h.at !== at); save('history'); return true; }));
ipcMain.handle('gr:bookmarks', guard(() => store.bookmarks));
ipcMain.handle('gr:stats', guard(() => ({ sessionGrams, measuredSites: Object.keys(store.measured).length, lite: store.settings.lite })));
ipcMain.handle('gr:settings', guard((_e, patch) => { if (patch && typeof patch.braveKey === 'string') { store.settings.braveKey = patch.braveKey.trim(); save('settings'); } return { hasBraveKey: !!(process.env.BRAVE_API_KEY || store.settings.braveKey), lite: store.settings.lite }; }));

// ---------- Menus and shortcuts ----------
function zoom(d) { const t = active(); if (t) { t.wc.setZoomLevel(d === 0 ? 0 : t.wc.getZoomLevel() + d); push(); } }
function buildMenu() {
  const mac = process.platform === 'darwin';
  const tpl = [
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => newTab(HOME) },
      { label: 'Reopen Closed Tab', accelerator: 'CmdOrCtrl+Shift+T', click: () => closed.length && newTab(closed.pop()) },
      { label: 'Open Location', accelerator: 'CmdOrCtrl+L', click: () => win.webContents.send('focusOmnibox') },
      { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => closeTab(activeId) },
      { type: 'separator' }, mac ? { role: 'close', label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W' } : { role: 'quit' } ] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      { type: 'separator' }, { label: 'Find…', accelerator: 'CmdOrCtrl+F', click: () => win.webContents.send('openFind') }] },
    { label: 'View', submenu: [
      { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => active()?.wc.reload() },
      { label: 'Hard Reload', accelerator: 'CmdOrCtrl+Shift+R', click: () => active()?.wc.reloadIgnoringCache() },
      { type: 'separator' },
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => zoom(0.5) },
      { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => zoom(-0.5) },
      { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => zoom(0) },
      { type: 'separator' },
      { label: 'Lite Mode (block images, video, fonts)', type: 'checkbox', checked: !!store.settings.lite, click: m => setLite(m.checked) },
      { type: 'separator' },
      { label: 'Developer Tools', accelerator: mac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I', click: () => active()?.wc.openDevTools({ mode: 'detach' }) },
      { role: 'togglefullscreen' } ] },
    { label: 'History', submenu: [
      { label: 'Back', accelerator: 'CmdOrCtrl+[', click: () => active()?.wc.navigationHistory.goBack() },
      { label: 'Forward', accelerator: 'CmdOrCtrl+]', click: () => active()?.wc.navigationHistory.goForward() },
      { label: 'Home', accelerator: 'CmdOrCtrl+Shift+H', click: () => active()?.wc.loadURL(HOME) },
      { label: 'Show History and Carbon Report', accelerator: 'CmdOrCtrl+Y', click: () => newTab('greenrank://history/') } ] },
    { label: 'Bookmarks', submenu: [
      { label: 'Bookmark This Page', accelerator: 'CmdOrCtrl+D', click: () => toggleBookmark() },
      { label: 'Show All Bookmarks', accelerator: 'CmdOrCtrl+Shift+O', click: () => newTab('greenrank://bookmarks/') } ] },
    { label: 'Tab', submenu: [
      { label: 'Next Tab', accelerator: 'Ctrl+Tab', click: () => cycle(1) },
      { label: 'Previous Tab', accelerator: 'Ctrl+Shift+Tab', click: () => cycle(-1) },
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => ({ label: 'Tab ' + n, accelerator: 'CmdOrCtrl+' + n, visible: false,
        click: () => { const t = n === 9 ? tabs[tabs.length - 1] : tabs[n - 1]; if (t) activate_(t.id); } })) ] },
    { role: 'windowMenu' }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}
function cycle(d) { const i = tabs.findIndex(t => t.id === activeId); if (i >= 0) activate_(tabs[(i + d + tabs.length) % tabs.length].id); }
function appMenuPopup() {
  Menu.buildFromTemplate([
    { label: 'New tab', click: () => newTab(HOME) },
    { label: 'History and carbon report', click: () => newTab('greenrank://history/') },
    { label: 'Bookmarks', click: () => newTab('greenrank://bookmarks/') },
    { type: 'separator' },
    { label: 'Lite mode', type: 'checkbox', checked: !!store.settings.lite, click: m => setLite(m.checked) },
    { label: 'Zoom in', click: () => zoom(0.5) }, { label: 'Zoom out', click: () => zoom(-0.5) }, { label: 'Actual size', click: () => zoom(0) },
    { type: 'separator' },
    { label: 'Open page in system browser', click: () => { const u = active()?.url; if (u && /^https?:/.test(u)) shell.openExternal(u); } },
    { label: 'Developer tools', click: () => active()?.wc.openDevTools({ mode: 'detach' }) }
  ]).popup({ window: win });
}

// ---------- Boot ----------
app.whenReady().then(() => {
  load('history', []); load('bookmarks', [
    { url: 'https://www.thegreenwebfoundation.org/', title: 'Green Web Foundation' },
    { url: 'https://solar.lowtechmagazine.com/', title: 'Low-tech Magazine' },
    { url: 'https://en.wikipedia.org/wiki/Sustainable_web_design', title: 'Sustainable web design' }]);
  load('measured', {}); load('settings', { lite: false, braveKey: '' });

  protocol.handle('greenrank', req => {
    const u = new URL(req.url), asset = path.basename(u.pathname);
    const file = /^[\w-]+\.(css|js|svg|png)$/.test(asset) ? asset
      : ({ newtab: 'newtab.html', history: 'history.html', bookmarks: 'bookmarks.html' }[u.hostname] || 'newtab.html');
    return net.fetch(pathToFileURL(path.join(__dirname, 'pages', file)).toString());
  });
  // Lite mode: drop the heaviest resource types to cut data and carbon.
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => {
    cb({ cancel: !!store.settings.lite && ['image', 'media', 'font'].includes(d.resourceType) });
  });
  buildMenu();
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { tabs = []; if (process.platform !== 'darwin') app.quit(); });
