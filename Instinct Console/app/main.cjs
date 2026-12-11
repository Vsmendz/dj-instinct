const {app,BrowserWindow,WebContentsView,Menu,ipcMain} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const file = name => path.join(__dirname,name);
const pluginPreload = path.join(__dirname,'..','mumusic.asar','dist','preload','preload.cjs');
const source = name => fs.readFileSync(file(name),'utf8');
const music = 'https://music.youtube.com';
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
process.env.INSTINCT_PLUGIN_HOST = '1';
if (!app.requestSingleInstanceLock()) app.quit();
let win, library, desktop, pluginHost, closing = false;
let hostView, warmB, pendingChoice, choiceId=0;
let protect = true, choose = true, selected = 0;
let shown=-1, libraryRect={x:0,y:900,width:1,height:1};
const decks = [null,null];
let generation=0, searchRevision=0;
let settingsOpen=false, fastMode=false, libraryHibernated=false, musicSession;
const INNERTUBE_CLIENT = {clientName:'WEB_REMIX',clientVersion:'1.20250101.01.00',hl:'pt-BR',gl:'BR'};


function silenceHostWindow(hostWin) {
  if (!hostWin || hostWin === win) return;
  hostWin.setSkipTaskbar?.(true);
  hostWin.hide?.();
  hostWin.show = () => {};
  hostWin.showInactive = () => {};
  hostWin.maximize = () => {};
  hostWin.restore = () => {};
  hostWin.focus = () => {};
  hostWin.on?.('show', () => { if (!closing) hostWin.hide?.(); });
}
app.once('browser-window-created', (_e,hostWin) => silenceHostWindow(hostWin));

const activeView = () => decks[shown]?.view || library;
function syncViewVisibility() {
  for (const v of [library,hostView,decks[1]?.view]) {
    if (!v) continue;
    if (pendingChoice || settingsOpen) {
      v.setVisible(false);
    } else if (v === library) {
      v.setVisible(!fastMode && !libraryHibernated);
    } else {
      v.setVisible(true);
    }
  }
}

function showView(index) {
  const view = ([0,1].includes(index) && decks[index]?.view) || library;
  for (const other of win.contentView.children) {
    if (other !== view) win.contentView.removeChildView(other);
  }
  if (!win.contentView.children.includes(view)) win.contentView.addChildView(view);
  shown = view === library ? -1 : index;

  view.setBounds(libraryRect);
  syncViewVisibility();
  notify('view',{index:shown,fast:fastMode,hibernated:libraryHibernated});
}

const allowed = url => {
  try {return [music,'https://accounts.google.com','https://consent.youtube.com','https://consent.google.com'].includes(new URL(url).origin);} catch {return false;}
};
function guardNavigation(wc) {
  wc.setWindowOpenHandler(() => ({action:'deny'}));
  wc.on('will-navigate',(event,url) => {if (!allowed(url)) event.preventDefault();});
  wc.on('will-redirect',(event,url) => {if (!allowed(url)) event.preventDefault();});
  wc.on('will-prevent-unload',event => event.preventDefault());
}
function remote(preload) {
  const view = new WebContentsView({webPreferences:{preload:file(preload),sandbox:true,contextIsolation:true,partition:'persist:music',backgroundThrottling:false}});
  guardNavigation(view.webContents);
  return view;
}
function pluginDeck() {
  const view = new WebContentsView({webPreferences:{preload:pluginPreload,sandbox:false,contextIsolation:true,partition:'persist:music',backgroundThrottling:false}});
  guardNavigation(view.webContents);
  return view;
}
const notify = (event,data) => { if (desktop && !desktop.isDestroyed()) desktop.send(event,data); };
const isLibrary = e => library && e.sender === library.webContents && e.senderFrame === e.sender.mainFrame && e.senderFrame.url.startsWith(music+'/');
const heads = [null, null];
function playHead(index) {
  const head = heads[index];
  if (head) load(index, head.id, head.title, false, true);
}
function load(index,id,title,hold=false,fromQueue=false) {
  if (!/^[\w-]{11}$/.test(id) || ![0,1].includes(index)) return;
  const previous = decks[index];
  // Deck A reuses MuMusic's detachable host view; Deck B spawns an isolated view with the same MuMusic plugin preload.
  const keepHost = index===0;
  const view = keepHost ? hostView : warmB;
  if(!keepHost)view.setBounds({x:0,y:0,width:960,height:540});
  const wc = view.webContents;
  wc.setAudioMuted(true);
  const d = decks[index] = {view,pendingTrack:hold ? null : id,ready:false,generation:++generation,auto:previous?.auto ?? true, gain:previous?.gain ?? 0.57, bands:previous?.bands ?? [0,0,0]};
  if(shown===index)showView(index);
  if (previous) {
    previous.dispose?.();
  }
  notify('loaded',{index,title,id});
  function ready() {
    d.ready = true;
    wc.send('control',{type:'mix',gain:d.gain,bands:d.bands,auto:d.auto});
    wc.send('control',{type:'queue',available:Boolean(heads[index])});
    if (fromQueue && d.pendingTrack) wc.send('control',{type:'start'});
  }
  const install = async () => {
    if (!wc.getURL().startsWith(music+'/watch') || decks[index] !== d) return;
    try {
      await wc.executeJavaScript('('+source('engine.js')+')('+source('vinyl.js')+','+JSON.stringify({gain:d.gain,bands:d.bands,auto:d.auto,host:true,hold,generation:d.generation})+')');
      await wc.executeJavaScript(source('sponsor.js'));
      if (decks[index] !== d) return;
      ready();
    } catch {if(decks[index]===d) notify('fault',{index,text:'Falha ao iniciar o áudio.'});}
  };
  const gone=()=>{d.playing=false;if (!closing && decks[index]===d) notify('fault',{index,text:'Player encerrado. Carregue a faixa novamente.'});};
  wc.on('dom-ready',install);
  wc.once('render-process-gone',gone);
  d.dispose=()=>{wc.off('dom-ready',install);wc.off('render-process-gone',gone);};
  const navigate=()=>wc.loadURL(music+'/watch?v='+id+'&list=RDAMVM'+id).catch(err => {
    if (err?.code==='ERR_ABORTED' || err?.errno===-3) return;
    if (decks[index]===d) notify('fault',{index,text:'Falha de conexão com o YouTube Music.'});
  });
  if(previous?.ready && !hold && !wc.isLoading()){
    const target={id,generation:d.generation,gain:d.gain,auto:d.auto,bands:d.bands};
    wc.executeJavaScript('window.instinctCue?.('+JSON.stringify(target)+')').then(ok=>{
      if(decks[index]!==d)return;
      if(ok) ready();
      else navigate();
    }).catch(()=>{if(decks[index]===d)navigate();});
  }else{
    if(wc.isLoading())wc.stop();
    navigate();
  }
}
async function runFastSearch(query,reqId) {
  if (!query || !musicSession?.fetch) {
    notify('search-results',{query,request:reqId,results:[],error:query ? 'Sessão indisponível.' : ''});
    return;
  }
  try {
    const res = await musicSession.fetch(music+'/youtubei/v1/search?prettyPrint=false',{
      method:'POST',signal:AbortSignal.timeout(12000),
      headers:{'Content-Type':'application/json','Origin':music},
      body:JSON.stringify({
        context:{client:INNERTUBE_CLIENT},
        query,
        params:'EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D',
      }),
    });
    if (!res.ok) throw new Error('HTTP '+res.status);
    const json = await res.json();
    if (reqId !== searchRevision) return;
    const results = [];
    const seen = new Set();
    const walk = node => {
      if (!node || typeof node !== 'object' || results.length >= 30) return;
      const r = node.musicResponsiveListItemRenderer;
      if (r) {
        const id = r.playlistItemData?.videoId
          || r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
        const cols = r.flexColumns || [];
        const title = cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map(x => x.text).join('');
        const subtitle = (cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || []).map(x => x.text).join('');
        const thumb = r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.at(-1)?.url || '';
        if (id && /^[\w-]{11}$/.test(id) && title && !seen.has(id)) {
          seen.add(id);
          results.push({id,title,subtitle,thumb});
        }
        return;
      }
      for (const v of Object.values(node)) walk(v);
    };
    walk(json);
    notify('search-results',{query,request:reqId,results});
  } catch {
    if (reqId === searchRevision) {
      notify('search-results',{query,request:reqId,results:[],error:'Falha ao buscar no YouTube Music.'});
    }
  }
}

function routeRequestedTrack(song) {
  if (!song || !/^[\w-]{11}$/.test(song.id)) return;
  let index = song.index;
  const title = String(song.title || 'Faixa').slice(0,200);
  if (![0,1].includes(index)) index = choose ? null : selected;
  if (song.prepare || index === null || (protect && decks[index]?.playing)) {
    pendingChoice = {id:song.id,title,request:++choiceId,prepare:!!song.prepare,subtitle:song.subtitle,thumb:song.thumb};
    syncViewVisibility();
    desktop.focus();
    notify('choose-track',pendingChoice);
    return;
  }
  load(index,song.id,title);
}

ipcMain.on('library-track', (e,song) => {
  if (!isLibrary(e)) return;
  routeRequestedTrack(song);
});

ipcMain.on('telemetry',(e,info) => {
  const index = decks.findIndex(d => d && d.view.webContents===e.sender);
  if (index!==-1 && e.senderFrame===e.sender.mainFrame && e.senderFrame.url.startsWith(music+'/')) {
    if(info.generation!==decks[index].generation)return;
    const d = decks[index];
    if (info.queueEnd) {
      if (heads[index]) playHead(index);
      else d.view.webContents.send('control',{type:d.auto ? 'next' : 'hold-end'});
      return;
    }
    if (d.pendingTrack && info.id === d.pendingTrack && info.playing && !info.ad && info.routed && !info.error) {
      notify('queue-started',{index,id:d.pendingTrack});
      d.pendingTrack = null;
    }
    if(typeof info.playing === 'boolean') decks[index].playing = info.playing;
    if(info.restore && !decks[index].auto){
      load(index,info.restore,info.title,true);
      return;
    }
    if(info.routed && e.sender.isAudioMuted())e.sender.setAudioMuted(false);
    notify('state',{...info,index});
  }
});
function wakeLibraryIfNeeded(targetUrl) {
  if (!libraryHibernated) return false;
  libraryHibernated = false;
  library.webContents.loadURL(targetUrl || music+'/').catch(() => notify('library-error',{}));
  return true;
}

ipcMain.on('desk',(e,msg) => {
  if (e.sender !== desktop || e.senderFrame !== desktop.mainFrame) return;
  if (msg.type === 'resolve-choice') {
    if (!pendingChoice || pendingChoice.request !== msg.request) return;
    const song = pendingChoice;
    pendingChoice = null;
    syncViewVisibility();
    // Recheck the current generation even if playback began with the picker open.
    if ([0,1].includes(msg.index)) {
      if (song.prepare) notify('prepare',{...song,index:msg.index});
      else routeRequestedTrack({...song,index:msg.index});
    }
    if (!fastMode) activeView()?.webContents.focus();
  } else if (msg.type === 'queue-head' && [0,1].includes(msg.index)) {
    const {index,head} = msg;
    heads[index] = head && /^[\w-]{11}$/.test(head.id) ? {id:head.id,title:String(head.title).slice(0,200)} : null;
    const d = decks[index];
    if (d?.ready) d.view.webContents.send('control',{type:'queue',available:Boolean(heads[index])});
  } else if (msg.type === 'start-queue' && [0,1].includes(msg.index)) {
    const d = decks[msg.index];
    if (!d?.playing) playHead(msg.index);
  } else if (msg.type === 'next' && heads[msg.index] && [0,1].includes(msg.index)) {
    playHead(msg.index);
  } else if (msg.type === 'settings') {
    settingsOpen = Boolean(msg.open);
    syncViewVisibility();
  } else if (msg.type === 'load-direct') {
    routeRequestedTrack(msg);
  } else if (msg.type === 'fast-search') {
    fastMode = true;
    showView(-1);
    const reqId = ++searchRevision;
    void runFastSearch(String(msg.query || '').trim().slice(0,160), reqId);
  } else if (msg.type === 'library-mode') {
    fastMode = Boolean(msg.fast);
    if (fastMode && shown !== -1) shown = -1;
    if (!fastMode) wakeLibraryIfNeeded(music+'/');
    showView(fastMode ? -1 : shown);
  } else if (msg.type === 'hibernate-library') {
    libraryHibernated = Boolean(msg.hibernate);
    if (libraryHibernated) {
      fastMode = true;
      syncViewVisibility();
      library.webContents.loadURL('about:blank').catch(() => {});
    } else {
      library.webContents.loadURL(music+'/').catch(() => notify('library-error',{}));
    }
    notify('view',{index:shown,fast:fastMode,hibernated:libraryHibernated});
  } else if (msg.type === 'bounds') {
    const r = msg.rect;
    libraryRect = {x:Math.round(r.x),y:Math.round(r.y),width:Math.max(1,Math.round(r.width)),height:Math.max(1,Math.round(r.height))};
    activeView()?.setBounds(libraryRect);
  } else if (msg.type === 'plugins') {
    const menu = Menu.getApplicationMenu()?.items.find(item => item.id === 'mumusic-plugins');
    menu?.submenu?.popup({window:win});
  } else if (msg.type === 'view') {
    if (msg.index === -1 && typeof msg.fast === 'boolean') fastMode = msg.fast;
    showView(msg.index);
  } else if (msg.type === 'browse') {
    fastMode = false;
    const url = msg.query ? music+'/search?q='+encodeURIComponent(msg.query) : music+(msg.library ? '/library' : '/');
    libraryHibernated = false;
    showView(-1);
    library.webContents.loadURL(url).catch(() => notify('library-error',{}));
  } else if (msg.type === 'prefs') {
    choose = msg.choose;
    selected = msg.index === 1 ? 1 : 0;
    protect = msg.protect !== false;
  } else {
    const d = decks[msg.index];
    if (!d) return;
    if (msg.type === 'mix') Object.assign(d,{gain:msg.gain,bands:msg.bands,auto:msg.auto});
    if (d.ready) d.view.webContents.send('control',msg);
  }
});

app.once('instinct-plugin-host', (player,view) => {
  pluginHost=player;
  musicSession=view.webContents.session;
  silenceHostWindow(pluginHost);
  hostView=view;
  hostView.setBounds({x:0,y:0,width:960,height:540});
  const hostWc = hostView.webContents;
  guardNavigation(hostWc);
  const rawHostSend = hostWc.send.bind(hostWc);
  hostWc.send = (channel, ...args) => {
    if (channel==='sponsorblock-skip') return;
    rawHostSend(channel, ...args);
    if (['plugin:enable','plugin:unload','config-changed'].includes(channel)) {
      const bWc = warmB?.webContents;
      if (bWc && !bWc.isDestroyed()) bWc.send(channel, ...args);
    }
  };
  pluginHost.webContents.setAudioMuted(true);
  pluginHost.on('close',event=>{if(!closing){event.preventDefault();pluginHost.hide();win?.focus();}});
  win = new BrowserWindow({title:'Instinct Console',width:1450,height:950,minWidth:920,minHeight:730,backgroundColor:'#080a0d',autoHideMenuBar:true,webPreferences:{preload:file('desktop-preload.cjs'),sandbox:true}});
  desktop=win.webContents;
  desktop.on('will-navigate',e=>e.preventDefault());
  desktop.on('did-start-loading',()=>{pendingChoice=null;settingsOpen=false;fastMode=false;wakeLibraryIfNeeded();showView(-1);});
  library=remote('library-preload.cjs');
  warmB=pluginDeck();
  warmB.webContents.setAudioMuted(true);
  warmB.webContents.loadURL(music).catch(()=>{});
  win.contentView.addChildView(library);
  library.setBounds({x:0,y:900,width:1,height:1});
  library.webContents.on('dom-ready',()=>{
    if (library.webContents.getURL().startsWith(music+'/')) {
      library.webContents.executeJavaScript(source('library.js')).catch(()=>notify('library-error',{}));
      library.webContents.executeJavaScript(source('sponsor.js')).catch(()=>{});
      library.webContents.setZoomFactor(0.85);
    }
  });
  // The old queue lives in YouTube Music's partition. Import it once per desktop profile.
  const importQueue = async () => {
    if (!library.webContents.getURL().startsWith(music+'/')) return;
    try {
      const items = await library.webContents.executeJavaScript("JSON.parse(localStorage.getItem('instinct-prep-v1') || '[]')");
      if (Array.isArray(items) && items.length) notify('legacy-queue',items);
    } catch {}
  };
  desktop.on('did-finish-load',importQueue);
  library.webContents.on('dom-ready',importQueue);
  library.webContents.setAudioMuted(true);
  library.webContents.loadURL(music).catch(()=>notify('library-error',{}));
  win.loadFile(file('desk.html'));
  win.on('close',()=>{closing=true;for(const v of [library,hostView,warmB])if(v&&!v.webContents.isDestroyed())v.webContents.close();pluginHost.destroy();});
});
app.on('before-quit',()=>{closing=true;});
app.on('second-instance',()=>{if(win){win.restore();win.focus();}});
app.on('window-all-closed',()=>app.quit());
