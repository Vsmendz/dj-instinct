import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createDOM, FakeElement } from './dom-shim.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, '../app');

function bootDesk(initialStorage = {}, midiInputs = new Map()) {
  const html = fs.readFileSync(path.join(appDir, 'desk.html'), 'utf8');
  const script = fs.readFileSync(path.join(appDir, 'desk.js'), 'utf8');
  const document = createDOM(html);
  const sent = [];
  const ipcHandlers = new Map();
  const storage = new Map(Object.entries(initialStorage));
  const winListeners = new Map();

  const consoleDJ = {
    send: msg => sent.push(JSON.parse(JSON.stringify(msg))),
    on: (key, fn) => ipcHandlers.set(key, fn),
  };

  const window = {
    document,
    consoleDJ,
    devicePixelRatio: 2,
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    navigator: {
      requestMIDIAccess: async () => ({ inputs: midiInputs, onstatechange: null }),
    },
    performance: { now: () => 1000 },
    ResizeObserver: class { observe() {} disconnect() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      event.target ??= document.activeElement || document.body;
      event.preventDefault ??= () => { event.defaultPrevented = true; };
      for (const fn of winListeners.get(event.type) || []) fn(event);
    },
  };
  window.window = window;

  const context = vm.createContext({
    ...window,
    window,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Float32Array,
    Set,
    Map,
    URL,
    console,
  });

  vm.runInContext(script, context, { filename: 'desk.js' });

  const emitMain = (channel, payload) => {
    const fn = ipcHandlers.get(channel);
    assert.ok(fn, `Missing consoleDJ listener for "${channel}"`);
    fn(payload);
  };

  return { document, window, sent, storage, emitMain };
}

test('defaults secondsPerTurn (#sensitivity) to 32, labels Plugins button for both decks, and renders authored SVG icons', () => {
  const { document } = bootDesk();
  const html = fs.readFileSync(path.join(appDir, 'desk.html'), 'utf8');
  assert.equal(document.querySelector('#sensitivity').value, '32');
  assert.equal(document.querySelector('#plugins span').textContent.trim(), 'Plugins',
    'Plugins button must apply to the whole console (both decks), not only Deck A');
  assert.equal(/[▶Ⅱ≋]/.test(html), false, 'desk.html must use authored inline SVGs instead of Unicode glyph substitutes');
  assert.ok(document.querySelectorAll('svg').length >= 6, 'expected authored inline SVG icons and rotary knobs');
});

test('enables Ver player button immediately on loaded while gating transport until ready, and toggles back to library', () => {
  const { document, sent, emitMain } = bootDesk();
  const deckA = document.querySelector('#a');
  const viewBtn = deckA.querySelector('.view-btn');
  assert.ok(viewBtn, 'expected .view-btn in Deck A');
  assert.equal(viewBtn.disabled, true, 'Ver player starts disabled when deck is empty');

  emitMain('loaded', { index: 0, id: 'dQw4w9WgXcQ', title: 'Around the World' });
  assert.equal(viewBtn.disabled, false, 'Ver player must be enabled as soon as a track is loaded so login/consent/errors can be resolved');
  assert.equal(deckA.querySelector('.play').disabled, true, 'Play stays disabled until ready');

  sent.length = 0;
  viewBtn.click();
  assert.deepEqual(sent.at(-1), { type: 'view', index: 0 });

  emitMain('view', { index: 0 });
  assert.equal(viewBtn.getAttribute('aria-pressed'), 'true');

  // Second click toggles back to library (-1)
  viewBtn.click();
  assert.deepEqual(sent.at(-1), { type: 'view', index: -1 });
});

test('central mixer renders HI/MID/LOW rotary SVG knobs without duplicate deck range sliders while preserving MIDI CC band indices and double-click reset', () => {
  const { document, sent } = bootDesk();
  assert.equal(document.querySelectorAll('#a .eq input[type="range"], #b .eq input[type="range"]').length, 0,
    'decks must not render bulky duplicate horizontal EQ range sliders');

  const knobsA = document.querySelectorAll('[data-channel="0"] .eq-knob');
  assert.equal(knobsA.length, 3, 'expected 3 rotary EQ knobs for Channel A in central mixer');
  assert.deepEqual(knobsA.map(k => k.dataset.bandLabel), ['HI', 'MID', 'LOW'], 'visual mixer order must be HI -> MID -> LOW top to bottom');

  // Double-click reset after programmatic/drag change on HI knob (band index 2)
  const hiKnob = knobsA[0];
  hiKnob.dispatchEvent({ type: 'pointerdown', pointerId: 1, clientY: 100 });
  hiKnob.dispatchEvent({ type: 'pointermove', pointerId: 1, clientY: 70 });
  hiKnob.dispatchEvent({ type: 'pointerup', pointerId: 1 });
  const boosted = sent.findLast(m => m.type === 'mix' && m.index === 0);
  assert.ok(boosted && boosted.bands[2] > 0, 'dragging top HI knob up must boost bands[2] (Agudo)');
  assert.equal(boosted.bands[0], 0);
  assert.equal(boosted.bands[1], 0);

  hiKnob.dispatchEvent({ type: 'dblclick' });
  const reset = sent.findLast(m => m.type === 'mix' && m.index === 0);
  assert.deepEqual(reset.bands, [0, 0, 0], 'double-clicking EQ knob must reset band to 0 dB');

  // Crossfader double-click reset to 50
  const cross = document.querySelector('#cross');
  cross.value = '15';
  cross.dispatchEvent({ type: 'input' });
  cross.dispatchEvent({ type: 'dblclick' });
  assert.equal(cross.value, '50');
});

test('sets visual CUE marker on timeline when paused and clears CUE on Shift+Click', () => {
  const { document, emitMain } = bootDesk();
  const deckA = document.querySelector('#a');

  emitMain('state', {
    index: 0, id: 'dQw4w9WgXcQ', title: 'One More Time', artist: 'Daft Punk',
    time: 45, duration: 180, playing: false, ready: true, ended: false, peak: 0,
  });

  const cueBtn = deckA.querySelector('.cue');
  const cueMark = deckA.querySelector('.cue-mark');
  assert.ok(cueMark, 'expected visual .cue-mark element inside waveform/timeline container');
  assert.equal(cueMark.hidden, true);

  cueBtn.click();
  assert.equal(cueMark.hidden, false);
  assert.equal(cueMark.style.getPropertyValue('--cue-pos'), '25%');

  // Shift+Click (via real DOM click event) clears CUE back to 0 and hides marker
  cueBtn.dispatchEvent({ type: 'click', bubbles: true, shiftKey: true });
  assert.equal(cueMark.hidden, true);
});

test('rotates jog wheel platter --angle immediately when dragged', () => {
  const { document, emitMain } = bootDesk();
  const platter = document.querySelector('#a .platter');
  emitMain('state', {
    index: 0, id: 'dQw4w9WgXcQ', title: 'Veridis Quo', artist: 'Daft Punk',
    time: 20, duration: 200, playing: false, ready: true, ended: false, peak: 0,
  });

  platter.dispatchEvent({ type: 'pointerdown', pointerId: 1, clientX: 170, clientY: 500 });
  platter.dispatchEvent({ type: 'pointermove', pointerId: 1, clientX: 330, clientY: 620 });
  const after = platter.style.getPropertyValue('--angle');
  assert.match(after, /^-?\d+(?:\.\d+)?deg$/, 'dragging jog wheel must set platter --angle in degrees');
  assert.notEqual(after, '0deg');
});

test('keyboard shortcuts control decks when body is focused but ignore typing inside #query or open #pick modal', () => {
  const { document, window, sent, emitMain } = bootDesk();
  emitMain('state', {
    index: 0, id: 'dQw4w9WgXcQ', title: 'Harder Better', artist: 'Daft Punk',
    time: 10, duration: 200, playing: false, ready: true, ended: false, peak: 0,
  });

  sent.length = 0;
  document.body.focus();
  window.dispatchEvent({ type: 'keydown', key: 'q', code: 'KeyQ' });
  assert.deepEqual(sent.at(-1), { type: 'play', index: 0 });

  // Key repeat while holding 'q' must NOT spam play/pause toggles
  sent.length = 0;
  window.dispatchEvent({ type: 'keydown', key: 'q', code: 'KeyQ', repeat: true });
  assert.equal(sent.length, 0, 'held key repeat must not re-toggle play/pause');

  // After dragging crossfader or volume fader (range input focused), shortcuts MUST still work!
  const cross = document.querySelector('#cross');
  cross.focus();
  window.dispatchEvent({ type: 'keydown', key: 'q', code: 'KeyQ', target: cross });
  assert.deepEqual(sent.at(-1), { type: 'play', index: 0 }, 'focus on range fader must not block deck shortcuts');

  // Shift+W clears Deck A CUE via keyboard without relying on non-standard element.click(opts)
  document.querySelector('#a .cue').click();
  assert.equal(document.querySelector('#a .cue-mark').hidden, false);
  window.dispatchEvent({ type: 'keydown', key: 'W', code: 'KeyW', shiftKey: true, target: cross });
  assert.equal(document.querySelector('#a .cue-mark').hidden, true, 'Shift+W must clear Deck A CUE in standard browsers');

  // Focus inside search input: pressing 'q' must NOT trigger deck play
  sent.length = 0;
  const query = document.querySelector('#query');
  query.focus();
  window.dispatchEvent({ type: 'keydown', key: 'q', code: 'KeyQ', target: query });
  assert.equal(sent.length, 0);

  // Open #pick modal: pressing 'q' must NOT trigger deck play
  document.body.focus();
  emitMain('choose-track', { id: 'dQw4w9WgXcQ', title: 'Modal Song', request: 7 });
  window.dispatchEvent({ type: 'keydown', key: 'q', code: 'KeyQ' });
  assert.equal(sent.filter(m => m.type === 'play').length, 0);
});

test('library.js injects A and B pills using Booth Hardware Pro amber (#ff9f1c) and cyan (#22d3ee) accents', () => {
  const libScript = fs.readFileSync(path.join(appDir, 'library.js'), 'utf8');
  const document = createDOM('<html><body></body></html>');
  const row = new FakeElement('ytmusic-responsive-list-item-renderer', document);
  const link = new FakeElement('a', document);
  link.setAttribute('href', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ');
  link.textContent = 'Digital Love';
  row.append(link);
  document.body.append(row);

  const loaded = [];
  const ctx = vm.createContext({
    document,
    window: { addEventListener() {} },
    MutationObserver: class { observe() {} },
    URL,
    setTimeout,
    consoleLibrary: { load: s => loaded.push(s) },
  });
  vm.runInContext(libScript, ctx, { filename: 'library.js' });
  vm.runInContext(libScript, ctx, { filename: 'library.js' });
  assert.equal(document.querySelectorAll('dialog').length, 0);

  const btns = row.querySelectorAll('.console-targets button');
  assert.equal(btns.length, 3);
  assert.equal(btns[2].getAttribute('aria-label'), 'Escolher fila do Deck A ou B');
  assert.match(btns[0].getAttribute('style') || '', /#ff9f1c/i);
  assert.match(btns[1].getAttribute('style') || '', /#22d3ee/i);
});

test('Hercules DJ Control Instinct MIDI CCs map accurately to LOW/MID/HI bands and jog rotation', async () => {
  const port = { state: 'connected', name: 'Hercules DJ Control Instinct', onmidimessage: null };
  const { document, sent } = bootDesk({}, new Map([['usb-1', port]]));
  await new Promise(r => setTimeout(r, 10));
  assert.equal(typeof port.onmidimessage, 'function');
  assert.equal(document.querySelector('#midi-pill').classList.contains('is-connected'), true);

  // CC 57 = Deck A LOW (bands[0]), value 127 -> +12 dB
  port.onmidimessage({ data: [176, 57, 127] });
  assert.deepEqual(sent.findLast(m => m.type === 'mix' && m.index === 0).bands, [12, 0, 0]);

  // CC 55 = Deck A HI (bands[2]), value 0 -> -24 dB
  port.onmidimessage({ data: [176, 55, 0] });
  assert.deepEqual(sent.findLast(m => m.type === 'mix' && m.index === 0).bands, [12, 0, -24]);

  // CC 50 = Deck A Jog wheel +4 ticks -> rotates platter
  port.onmidimessage({ data: [176, 50, 4] });
  assert.match(document.querySelector('#a .platter').style.getPropertyValue('--angle'), /11\.25deg/);
});

test('fault event stops playing state and disables transport while keeping Ver player enabled for recovery', () => {
  const { document, emitMain } = bootDesk();
  const deckA = document.querySelector('#a');

  emitMain('state', {
    index: 0, id: 'dQw4w9WgXcQ', title: 'Alive', artist: 'Daft Punk',
    time: 30, duration: 180, playing: true, ready: true, ended: false, peak: 0.4,
  });
  assert.equal(deckA.classList.contains('on-air'), true);
  assert.equal(deckA.querySelector('.play').disabled, false);

  emitMain('fault', { index: 0, text: 'Player encerrado. Carregue a faixa novamente.' });
  assert.equal(deckA.classList.contains('on-air'), false, 'fault must clear on-air state');
  assert.equal(deckA.querySelector('.play').disabled, true, 'fault must disable transport buttons');
  assert.equal(deckA.querySelector('.timeline').disabled, true, 'fault must disable timeline scrubber');
  assert.equal(deckA.querySelector('.view-btn').disabled, false, 'Ver player must remain enabled after fault');
});

test('clicking inside #pick modal padding does not accidentally dismiss the dialog', () => {
  const { document, emitMain } = bootDesk();
  const picker = document.querySelector('#pick');
  emitMain('choose-track', { id: 'dQw4w9WgXcQ', title: 'Padding Test', request: 9 });
  assert.equal(picker.open, true);

  // FakeElement getBoundingClientRect returns { left: 10, top: 500, width: 320, height: 40 }
  picker.dispatchEvent({ type: 'click', target: picker, clientX: 25, clientY: 515 });
  assert.equal(picker.open, true, 'click inside dialog bounds (inner padding) must not dismiss modal');

  picker.dispatchEvent({ type: 'click', target: picker, clientX: 5, clientY: 100 });
  assert.equal(picker.open, false, 'click outside dialog bounds (backdrop) must dismiss modal');
});

test('library.js decorates ytmusic-card-shelf-renderer (Top Result) and intercepts Reproduzir button without hijacking Salvar', () => {
  const libScript = fs.readFileSync(path.join(appDir, 'library.js'), 'utf8');
  const document = createDOM('<html><head></head><body></body></html>');

  // Build real Top Result card structure matching live YouTube Music search?q=pos
  const card = new FakeElement('ytmusic-card-shelf-renderer', document);
  card.data = {
    title: {
      runs: [{
        text: 'Pós (Ao Vivo)',
        navigationEndpoint: { watchEndpoint: { videoId: '7qcq8wAX9pU' } },
      }],
    },
  };

  const buttonsBar = new FakeElement('div', document);
  buttonsBar.className = 'buttons-container';

  const playRenderer = new FakeElement('yt-button-renderer', document);
  playRenderer.data = {
    text: { runs: [{ text: 'Reproduzir' }] },
    command: { watchEndpoint: { videoId: '7qcq8wAX9pU' } },
  };
  const innerPlayBtn = new FakeElement('button', document);
  innerPlayBtn.setAttribute('aria-label', 'Reproduzir');
  innerPlayBtn.textContent = 'Reproduzir';
  playRenderer.append(innerPlayBtn);

  const saveRenderer = new FakeElement('yt-button-renderer', document);
  saveRenderer.data = {
    text: { runs: [{ text: 'Salvar' }] },
    command: { modalEndpoint: {} },
  };
  const innerSaveBtn = new FakeElement('button', document);
  innerSaveBtn.setAttribute('aria-label', 'Salvar na playlist');
  innerSaveBtn.textContent = 'Salvar';
  saveRenderer.append(innerSaveBtn);

  buttonsBar.append(playRenderer, saveRenderer);

  // Nested secondary list item inside card shelf ("MAIS DO YOUTUBE")
  const childRow = new FakeElement('ytmusic-responsive-list-item-renderer', document);
  const childLink = new FakeElement('a', document);
  childLink.setAttribute('href', 'https://music.youtube.com/watch?v=GOxe0pVUuNk');
  childLink.textContent = 'Secondary Result';
  childRow.append(childLink);

  card.append(buttonsBar, childRow);
  document.body.append(card);

  const winListeners = new Map();
  const loaded = [];
  const ctx = vm.createContext({
    document,
    window: {
      location: { href: 'https://music.youtube.com/search?q=pos' },
      addEventListener(type, fn) { winListeners.set(type, fn); },
    },
    HTMLVideoElement: FakeElement,
    MutationObserver: class { observe() {} },
    URL,
    performance: { now: () => 5000 },
    setTimeout,
    consoleLibrary: { load: s => loaded.push(JSON.parse(JSON.stringify(s))) },
  });
  vm.runInContext(libScript, ctx, { filename: 'library.js' });

  // 1. Top Result card must get its own A and B buttons loading 7qcq8wAX9pU (NOT the nested child row!)
  const cardTargets = buttonsBar.querySelectorAll('.console-targets button');
  assert.equal(cardTargets.length, 3, 'Top Result card buttons bar must receive A and B deck pills');
  cardTargets[0].click();
  assert.deepEqual(loaded.at(-1), { id: '7qcq8wAX9pU', title: 'Pós (Ao Vivo)', index: 0 });

  // 2. Clicking "Reproduzir" button inside Top Result card intercepts click and loads into console!
  loaded.length = 0;
  let prevented = false;
  const clickHandler = winListeners.get('click');
  assert.equal(typeof clickHandler, 'function');
  clickHandler({
    target: innerPlayBtn,
    preventDefault() { prevented = true; },
    stopImmediatePropagation() {},
  });
  assert.equal(prevented, true, 'clicking Reproduzir must prevent YouTube Music 3rd view playback');
  assert.deepEqual(loaded.at(-1), { id: '7qcq8wAX9pU', title: 'Pós (Ao Vivo)' });

  // 3. Clicking "Salvar" button must NOT be hijacked
  loaded.length = 0;
  prevented = false;
  clickHandler({
    target: innerSaveBtn,
    preventDefault() { prevented = true; },
    stopImmediatePropagation() {},
  });
  assert.equal(prevented, false, 'clicking Salvar must not be blocked');
  assert.equal(loaded.length, 0);
});

test('library.js safety net pauses any accidental <video> playback in the 3rd view and forwards the track to consoleLibrary', () => {
  const libScript = fs.readFileSync(path.join(appDir, 'library.js'), 'utf8');
  const document = createDOM('<html><head></head><body></body></html>');
  const docListeners = new Map();
  document.addEventListener = (type, fn) => { docListeners.set(type, fn); };

  const player = new FakeElement('div', document);
  player.id = 'movie_player';
  player.getVideoData = () => ({ video_id: '7qcq8wAX9pU', title: 'Pós (Ao Vivo)' });
  const vid = new FakeElement('video', document);
  let paused = false;
  vid.pause = () => { paused = true; };
  document.body.append(player, vid);

  const loaded = [];
  const ctx = vm.createContext({
    document,
    window: {
      location: { href: 'https://music.youtube.com/search?q=pos' },
      addEventListener() {},
    },
    HTMLVideoElement: FakeElement,
    MutationObserver: class { observe() {} },
    URL,
    performance: { now: () => 9000 },
    setTimeout,
    consoleLibrary: { load: s => loaded.push(JSON.parse(JSON.stringify(s))) },
  });
  vm.runInContext(libScript, ctx, { filename: 'library.js' });

  const playListener = docListeners.get('play');
  assert.equal(typeof playListener, 'function', 'expected capture-phase play listener on document in library.js');
  playListener({ target: vid, stopImmediatePropagation() {} });
  assert.equal(paused, true, '3rd view video must be paused immediately');
  assert.deepEqual(loaded.at(-1), { id: '7qcq8wAX9pU', title: 'Pós (Ao Vivo)' });
});

test('hybrid fast-search renders native results, manages persistent DJ Prep Crate, and toggles YTM WebView hibernation', () => {
  const { document, sent, emitMain } = bootDesk();

  const query = document.querySelector('#query');
  query.value = 'Daft Punk';
  document.querySelector('#search-form').dispatchEvent({ type: 'submit' });
  assert.deepEqual(sent.at(-1), { type: 'fast-search', query: 'Daft Punk' });

  emitMain('view', { index: -1, fast: true, hibernated: false });
  assert.equal(document.querySelector('#fast-panel').hidden, false, 'fast-panel must be visible in fast mode');

  emitMain('search-results', {
    query: 'Daft Punk',
    request: 1,
    results: [
      { id: 'FGBhQbmPwH8', title: 'One More Time', subtitle: 'Daft Punk • 5:20', thumb: '' },
      { id: 'sOS9aOIXPEk', title: 'Something About Us', subtitle: 'Daft Punk • 3:52', thumb: '' },
    ],
  });

  const rows = document.querySelectorAll('#fast-results .fast-row');
  assert.equal(rows.length, 2, 'expected 2 native search result rows');

  // Add first result to DJ Prep Crate (+ Fila)
  rows[0].querySelector('.crate-add').click();
  const song = sent.at(-1);
  assert.equal(song.prepare, true);
  emitMain('choose-track', {...song,request:10});
  assert.equal(document.querySelector('#pick-title').textContent,'Adicionar a qual fila?');
  document.querySelector('#pick').close('1');
  assert.deepEqual(sent.at(-1),{type:'resolve-choice',request:10,index:1});
  emitMain('prepare', {...song,index:1});
  const crateRows = document.querySelectorAll('#crate-list .crate-row');
  assert.equal(crateRows.length, 1, 'expected track added to DJ Prep Crate');

  // Load queued track directly into Deck B from Crate
  sent.length = 0;
  crateRows[0].querySelector('.load-b').click();
  assert.deepEqual(sent.at(-1), { type: 'load-direct', id: 'FGBhQbmPwH8', title: 'One More Time', index: 1 });

  // Toggle YTM WebView hibernation to save RAM during mixing
  const hibBtn = document.querySelector('#hibernate-ytm');
  assert.ok(hibBtn, 'expected #hibernate-ytm toggle button');
  hibBtn.click();
  assert.deepEqual(sent.at(-1), { type: 'hibernate-library', hibernate: true });
});

test('picker tracks transport live, meters reveal a fixed scale and protection persists', () => {
  const {document, emitMain, storage} = bootDesk();
  const lock = document.querySelector('#protect');
  assert.equal(lock.checked, true);
  const track = {index:0,id:'dQw4w9WgXcQ',title:'A'};
  emitMain('loaded', track);
  emitMain('choose-track', {...track,request:2});
  emitMain('state', {...track,ready:true,playing:true,peak:0.25});
  assert.equal(document.querySelector('.pick-a').disabled, true);
  assert.equal(document.querySelector('.pick-b').disabled, false);
  assert.equal(document.querySelector('.meter-col i').style.clipPath, 'inset(50.0% 0 0)');
  emitMain('state', {...track,ready:true,playing:false,peak:0});
  assert.equal(document.querySelector('.pick-a').disabled, false);
  lock.checked = false;
  lock.onchange();
  assert.equal(bootDesk(Object.fromEntries(storage)).document.querySelector('#protect').checked, false);
});

test('queue moves in both directions, preserves order after restart and never sends a load', () => {
  const {document, emitMain, sent, storage} = bootDesk();
  for (const title of ['A','B','C']) emitMain('prepare', {id:title.repeat(11),title});
  sent.length = 0;
  document.querySelectorAll('.move-up')[2].click();
  document.querySelector('.move-down').click();
  const restored = bootDesk(Object.fromEntries(storage)).document;
  assert.deepEqual([...restored.querySelectorAll('.crate-row b')].map(e => e.textContent), ['C','A','B']);
  assert.equal(restored.querySelector('.move-up').disabled, true);
  assert.equal(restored.querySelectorAll('.move-down')[2].disabled, true);
  assert.deepEqual(sent.map(m => m.type), ['queue-head','queue-head']);
});

test('migrates the old list once, selects and clears each deck independently, preserves the other after restart', () => {
  const track = {id:'FGBhQbmPwH8',title:'One More Time'};
  const h = bootDesk({'console-crate':JSON.stringify([track])});
  const q = selector => h.document.querySelector(selector);
  assert.equal(q('#queue-a span').textContent,'1');
  assert.equal(q('#queue-b span').textContent,'0');
  h.emitMain('prepare',{...track,index:1});
  h.emitMain('prepare',{...track,index:1});
  assert.equal(q('#queue-b span').textContent,'1');
  q('#play-queue').click();
  assert.deepEqual(h.sent.at(-1),{type:'start-queue',index:1});
  h.emitMain('queue-started',{index:0,id:track.id});
  assert.equal(q('#queue-a span').textContent,'0');
  assert.equal(q('#queue-b span').textContent,'1');
  const restored = bootDesk(Object.fromEntries(h.storage));
  assert.equal(restored.document.querySelector('#queue-a span').textContent,'0');
  assert.equal(restored.document.querySelector('#queue-b span').textContent,'1');
  restored.document.querySelector('#clear-crate').click();
  assert.deepEqual(JSON.parse(restored.storage.get('console-queues')), [[],[]]);
});

test('a playing deck accepts queue additions without replacing the song', () => {
  const h = bootDesk();
  h.emitMain('state',{index:0,id:'FGBhQbmPwH8',playing:true,ready:true});
  h.emitMain('choose-track',{prepare:true,id:'sOS9aOIXPEk',title:'Next',request:4});
  assert.equal(h.document.querySelector('.pick-a').disabled,false);
  h.emitMain('prepare',{index:0,id:'sOS9aOIXPEk',title:'Next'});
  assert.equal(h.document.querySelector('#play-queue').disabled,true);
  assert.equal(h.sent.at(-1).type,'queue-head');
});
