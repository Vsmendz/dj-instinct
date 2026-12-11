import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import Module from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mainPath = path.resolve(__dirname, '../app/main.cjs');

function createHarness() {
  const appEvents = new EventEmitter();
  const ipcEvents = new EventEmitter();
  const sentToDesktop = [];
  const createdViews = [];
  let mainWin = null;

  class FakeWebContents extends EventEmitter {
    constructor(initialUrl = 'https://music.youtube.com/') {
      super();
      this.url = initialUrl;
      this.muted = false;
      this.destroyed = false;
      this.focused = false;
      this.loading = false;
      this.stopCalls = 0;
      this.executed = [];
      this.mainFrame = { url: this.url };
      this.sent = [];
      this.nextLoadError = null;
    }
    setWindowOpenHandler() {}
    setAudioMuted(flag) { this.muted = flag; }
    isAudioMuted() { return this.muted; }
    isDestroyed() { return this.destroyed; }
    isLoading() { return this.loading; }
    stop() { this.stopCalls++; this.loading = false; }
    getURL() { return this.url; }
    setZoomFactor() {}
    focus() { this.focused = true; }
    close() { this.destroyed = true; }
    send(channel, payload, ...rest) { this.sent.push({ channel, payload, rest }); }
    async executeJavaScript(code) { this.executed.push(code); return undefined; }
    async loadURL(url) {
      if (this.nextLoadError) {
        const err = this.nextLoadError;
        this.nextLoadError = null;
        throw err;
      }
      const normalized = new URL(url).toString();
      this.url = normalized;
      this.mainFrame.url = normalized;
      this.emit('dom-ready');
    }
  }

  class FakeWebContentsView {
    constructor(opts = {}) {
      this.options = opts;
      this.webContents = new FakeWebContents();
      this.bounds = { x: 0, y: 0, width: 1, height: 1 };
      this.visible = true;
      createdViews.push(this);
    }
    setBounds(rect) { this.bounds = rect; }
    setVisible(flag) { this.visible = flag; }
  }

  class FakeBrowserWindow extends EventEmitter {
    constructor(opts = {}) {
      super();
      this.options = opts;
      this.visible = opts.show !== false;
      this.skipTaskbar = Boolean(opts.skipTaskbar);
      this.webContents = new FakeWebContents('file:///desk.html');
      this.webContents.send = (channel, payload) => sentToDesktop.push({ channel, payload });
      this.contentView = {
        children: [],
        addChildView(v) { if (!this.children.includes(v)) this.children.push(v); },
        removeChildView(v) { this.children = this.children.filter(item => item !== v); },
      };
      mainWin = this;
      appEvents.emit('browser-window-created', {}, this);
    }
    async loadFile() {}
    show() { this.visible = true; }
    showInactive() { this.visible = true; }
    maximize() { this.visible = true; } // Matches Win32 Electron behavior where maximize() shows a hidden window!
    setSkipTaskbar(flag) { this.skipTaskbar = Boolean(flag); }
    isVisible() { return this.visible; }
    focus() {}
    restore() {}
    hide() { this.visible = false; }
    destroy() {}
  }

  const fakeElectron = {
    app: Object.assign(appEvents, {
      commandLine: { appendSwitch() {} },
      requestSingleInstanceLock: () => true,
      quit() {},
    }),
    BrowserWindow: FakeBrowserWindow,
    WebContentsView: FakeWebContentsView,
    Menu: { getApplicationMenu: () => ({ items: [] }) },
    ipcMain: ipcEvents,
  };

  const originalLoad = Module._load;
  delete Module._cache[mainPath];
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    Module._load(mainPath, null, false);
  } finally {
    Module._load = originalLoad;
  }

  const pluginHost = new FakeBrowserWindow({show:false});
  pluginHost.maximize();
  const hostView = new FakeWebContentsView();
  appEvents.emit('instinct-plugin-host', pluginHost, hostView);

  const library = createdViews.find(v => v !== hostView);
  const desktop = mainWin.webContents;

  const sendFromLibrary = song => {
    ipcEvents.emit('library-track', {
      sender: library.webContents,
      senderFrame: library.webContents.mainFrame,
    }, song);
  };

  const sendFromDesk = msg => {
    ipcEvents.emit('desk', {
      sender: desktop,
      senderFrame: desktop.mainFrame,
    }, msg);
  };

  const telemetry = (playing, generation = 1) => ipcEvents.emit('telemetry', {
    sender: hostView.webContents, senderFrame: hostView.webContents.mainFrame,
  }, typeof playing === "object" ? {generation,...playing} : {playing, generation});
  return { mainWin, pluginHost, desktop, library, hostView, createdViews, sentToDesktop, sendFromLibrary, sendFromDesk, telemetry };
}

test('hides currently active deck view when choose-track opens and restores it on resolve-choice', () => {
  const h = createHarness();

  // Load Deck A directly and switch active view to Deck A (index 0 -> hostView)
  h.sendFromLibrary({ id: 'dQw4w9WgXcQ', title: 'Track A', index: 0 });
  h.sendFromDesk({ type: 'view', index: 0 });
  assert.equal(h.mainWin.contentView.children.includes(h.hostView), true);
  assert.equal(h.hostView.visible, true);

  // Trigger track choice without explicit deck index while Deck A player view is shown
  h.sendFromLibrary({ id: '9bZkp7q19f0', title: 'Pending Song' });
  const choiceMsg = h.sentToDesktop.findLast(m => m.channel === 'choose-track');
  assert.ok(choiceMsg, 'expected choose-track IPC notification');
  assert.equal(h.hostView.visible, false, 'active deck view must be hidden so HTML <dialog> is not covered');

  // Cancel modal choice (-1) and verify active deck view becomes visible again
  h.sendFromDesk({ type: 'resolve-choice', request: choiceMsg.payload.request, index: -1 });
  assert.equal(h.hostView.visible, true, 'active deck view must be restored after modal closes');
  assert.equal(h.library.visible, true, 'library view must also remain visible');
});

test('restores hidden WebContentsViews, resets active deck view to library, and clears pending choice when desktop UI reloads', () => {
  const h = createHarness();

  h.sendFromLibrary({ id: 'dQw4w9WgXcQ', title: 'Track A', index: 0 });
  h.sendFromDesk({ type: 'view', index: 0 });
  assert.equal(h.mainWin.contentView.children.includes(h.hostView), true);

  h.sendFromLibrary({ id: '9bZkp7q19f0', title: 'Reload Test' });
  assert.equal(h.hostView.visible, false);

  // Simulate user or dev reloading desk.html (Ctrl+R) while deck view was active and modal was open
  h.desktop.emit('did-start-loading');
  assert.equal(h.hostView.visible, true, 'deck view visibility must recover');
  assert.equal(h.library.visible, true, 'library visibility must recover automatically on desktop reload');
  assert.equal(h.mainWin.contentView.children.includes(h.library), true, 'desktop reload must return contentView to library so main and renderer stay in sync');
});

test('showView switches between deck view and library and always ensures target view is visible', () => {
  const h = createHarness();
  h.sendFromLibrary({ id: 'dQw4w9WgXcQ', title: 'Track A', index: 0 });

  h.hostView.setVisible(false);
  h.sendFromDesk({ type: 'view', index: 0 });
  assert.equal(h.hostView.visible, true);
  assert.deepEqual(h.sentToDesktop.at(-1), { channel: 'view', payload: { index: 0, fast: false, hibernated: false } });

  h.library.setVisible(false);
  h.sendFromDesk({ type: 'view', index: -1 });
  assert.equal(h.library.visible, true);
  assert.equal(h.mainWin.contentView.children.includes(h.library), true);
  assert.deepEqual(h.sentToDesktop.at(-1), { channel: 'view', payload: { index: -1, fast: false, hibernated: false } });
});

test('Deck A prevents will-prevent-unload, stops in-flight navigation, and ignores benign ERR_ABORTED (-3) rejections', async () => {
  const h = createHarness();

  // Verify will-prevent-unload calls preventDefault on hostView (Deck A)
  let unloadPrevented = false;
  h.hostView.webContents.emit('will-prevent-unload', { preventDefault() { unloadPrevented = true; } });
  assert.equal(unloadPrevented, true, 'hostView must prevent YouTube Music beforeunload from blocking track changes');

  // Simulate in-flight initial homepage load + ERR_ABORTED (-3) rejection
  h.hostView.webContents.loading = true;
  h.hostView.webContents.nextLoadError = Object.assign(new Error('ERR_ABORTED (-3)'), { code: 'ERR_ABORTED', errno: -3 });
  h.sendFromLibrary({ id: 'FGBhQbmPwH8', title: 'One More Time', index: 0 });
  await new Promise(r => setTimeout(r, 10));

  assert.equal(h.hostView.webContents.stopCalls, 1, 'must stop stale in-flight load before navigating deck');
  const faults = h.sentToDesktop.filter(m => m.channel === 'fault');
  assert.equal(faults.length, 0, 'ERR_ABORTED (-3) must never emit Falha de conexão fault on Deck A');
});

test('both Deck A and Deck B run with MuMusic plugin host graph, receive live plugin broadcasts, and isolate per-deck SponsorBlock', async () => {
  const h = createHarness();

  h.sendFromLibrary({ id: 'FGBhQbmPwH8', title: 'Track A', index: 0 });
  h.sendFromLibrary({ id: 'sOS9aOIXPEk', title: 'Track B', index: 1 });
  await new Promise(r => setTimeout(r, 10));

  const deckBView = h.createdViews.at(-1);
  assert.match(deckBView.options?.webPreferences?.preload || '', /mumusic\.asar[\\/]dist[\\/]preload[\\/]preload\.cjs$/,
    'Deck B must use MuMusic preload so all MuMusic plugins run on Deck B too');
  assert.equal(deckBView.options?.webPreferences?.sandbox, false,
    'MuMusic preload requires sandbox:false to initialize preload & renderer plugins');

  // Both decks must initialize engine.js with host:true so instinctPluginGraph audio plugins are routed
  assert.equal(h.hostView.webContents.executed.some(code => code.includes('"host":true')), true);
  assert.equal(deckBView.webContents.executed.some(code => code.includes('"host":true')), true);

  // Both decks must run per-deck sponsor.js and drop unsourced global sponsorblock-skip broadcasts
  h.hostView.webContents.send('sponsorblock-skip', [[0, 15]]);
  assert.equal(h.hostView.webContents.sent.some(m => m.channel === 'sponsorblock-skip'), false,
    'global sponsorblock-skip must be dropped so Deck B video changes do not overwrite Deck A segments');

  // Toggling or configuring a plugin in the Plugins menu must broadcast to Deck B as well as Deck A
  h.hostView.webContents.send('plugin:enable', 'visualizer');
  h.hostView.webContents.send('config-changed', 'audio-compressor', { enabled: true });
  assert.equal(deckBView.webContents.sent.some(m => m.channel === 'plugin:enable' && m.payload === 'visualizer'), true,
    'Deck B must receive live plugin:enable events from MuMusic');
  assert.equal(deckBView.webContents.sent.some(m => m.channel === 'config-changed' && m.payload === 'audio-compressor'), true,
    'Deck B must receive live config-changed events from MuMusic');

  // Deck-private control messages to Deck A must NOT leak to Deck B
  deckBView.webContents.sent.length = 0;
  h.hostView.webContents.send('control', { type: 'play', index: 0 });
  assert.equal(deckBView.webContents.sent.some(m => m.channel === 'control'), false,
    'deck-private control IPC must never forward across decks');
});

test('keeps MuMusic dummy pluginHost BrowserWindow completely hidden and off the taskbar even when window-maximized is true', () => {
  const h = createHarness();
  assert.equal(h.pluginHost.isVisible(), false, 'dummy black pluginHost window must never become visible via maximize() or show()');
  assert.equal(h.pluginHost.skipTaskbar, true, 'dummy black pluginHost window must skip Windows taskbar');
  h.pluginHost.show();
  assert.equal(h.pluginHost.isVisible(), false, 'subsequent pluginHost.show() calls must remain suppressed');
  assert.equal(h.mainWin.isVisible(), true, 'real Instinct Console window must remain visible');
});

test('a playing deck rejects library, queue and default loads, including stale choice and telemetry', () => {
  const h = createHarness();
  const song = {id:'9bZkp7q19f0', title:'Next'};
  h.sendFromLibrary({id:'dQw4w9WgXcQ', index:0});
  h.sendFromLibrary(song);
  const choice = () => h.sentToDesktop.findLast(m => m.channel === 'choose-track').payload.request;
  const first = choice();
  h.telemetry(true);
  h.telemetry(false, 0);
  h.sendFromDesk({type:'resolve-choice', request:first, index:0});
  assert.ok(choice() > first);
  h.sendFromDesk({type:'resolve-choice', request:choice(), index:-1});
  h.sendFromDesk({type:'prefs', choose:false, index:0, protect:true});
  for (const load of [
    () => h.sendFromLibrary(song),
    () => h.sendFromLibrary({...song, index:0}),
    () => h.sendFromDesk({...song, type:'load-direct', index:0}),
  ]) {
    const before = choice();
    load();
    assert.ok(choice() > before);
    assert.match(h.hostView.webContents.url, /dQw4w9WgXcQ/);
    h.sendFromDesk({type:'resolve-choice', request:choice(), index:-1});
  }
  h.telemetry(false);
  h.sendFromLibrary(song);
  assert.match(h.hostView.webContents.url, /9bZkp7q19f0/);
});

test('load protection can be turned off explicitly', () => {
  const h = createHarness();
  h.sendFromLibrary({id:'dQw4w9WgXcQ', index:0});
  h.telemetry(true);
  h.sendFromDesk({type:'prefs', choose:false, protect:false, index:0});
  h.sendFromLibrary({id:'9bZkp7q19f0'});
  assert.match(h.hostView.webContents.url, /9bZkp7q19f0/);
});

test('library asks for a queue even with default deck enabled and restores the view on cancel', () => {
  const h = createHarness();
  h.sendFromDesk({type:'prefs',choose:false,index:0});
  h.sendFromLibrary({id:'FGBhQbmPwH8',prepare:true});
  const pick = h.sentToDesktop.at(-1);
  assert.equal(pick.channel,'choose-track');
  assert.equal(h.library.visible,false);
  h.sendFromDesk({type:'resolve-choice',request:pick.payload.request,index:-1});
  assert.equal(h.library.visible,true);
  assert.ok(!h.sentToDesktop.some(m=>m.channel==='prepare'||m.channel==='loaded'));
});

test('queue end advances only that deck and consumes once on matching routed music, never on ads or stale events', async () => {
  const h = createHarness();
  const a = {id:'FGBhQbmPwH8',title:'A'};
  const b = {id:'sOS9aOIXPEk',title:'B'};
  h.sendFromLibrary({id:'dQw4w9WgXcQ',index:0});
  h.sendFromDesk({type:'queue-head',index:0,head:a});
  h.sendFromDesk({type:'queue-head',index:1,head:b});
  h.telemetry({queueEnd:true});
  h.telemetry({queueEnd:true});
  await new Promise(resolve=>setTimeout(resolve,15));
  assert.deepEqual(h.sentToDesktop.filter(m=>m.channel==='loaded').map(m=>m.payload.id),['dQw4w9WgXcQ',a.id]);
  assert.ok(h.hostView.webContents.sent.some(m=>m.payload.type==='start'));
  const state = {playing:true,routed:true,id:a.id};
  for (const extra of [{ad:true},{routed:false},{id:b.id},{error:'network'}]) h.telemetry({...state,...extra},2);
  const consumed = () => h.sentToDesktop.filter(m=>m.channel==='queue-started');
  assert.equal(consumed().length,0);
  h.telemetry(state,2);
  h.telemetry(state,2);
  assert.deepEqual(consumed().map(m=>m.payload),[{index:0,id:a.id}]);
  h.sendFromDesk({type:'queue-head',index:0,head:null});
  h.sendFromDesk({type:'next',index:0});
  assert.equal(h.hostView.webContents.sent.at(-1).payload.type,'next');
  h.sendFromDesk({type:'start-queue',index:1});
  assert.equal(h.sentToDesktop.at(-1).payload.id,b.id);
});

test('manual cue stays paused until Play and acknowledges the loaded track only on actual playback', async () => {
  const h = createHarness();
  const song = {id:'FGBhQbmPwH8',title:'A'};
  h.sendFromDesk({type:'queue-head',index:0,head:song});
  h.sendFromDesk({type:'load-direct',index:0,...song});
  await new Promise(resolve=>setTimeout(resolve,15));
  assert.ok(!h.hostView.webContents.sent.some(m=>m.payload.type==='start'));
  h.telemetry({...song,routed:true,playing:false});
  assert.ok(!h.sentToDesktop.some(m=>m.channel==='queue-started'));
  h.telemetry({...song,routed:true,playing:true});
  assert.deepEqual(h.sentToDesktop.find(m=>m.channel==='queue-started').payload,{index:0,id:song.id});
});
