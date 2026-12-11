'use strict';
const $ = s => document.querySelector(s);
const send = msg => window.consoleDJ.send(msg);
const defaults = { protect: true, choose: true, index: 0, wheel: 'both', secondsPerTurn: 32, auto: [true, true] };
let prefs;
try {
  prefs = { ...defaults, ...JSON.parse(localStorage.getItem('console-prefs') || '{}') };
} catch {
  prefs = { ...defaults };
}
if (!Array.isArray(prefs.auto)) prefs.auto = [true, true];
const save = () => localStorage.setItem('console-prefs', JSON.stringify(prefs));
const clock = t => Math.floor((t || 0) / 60) + ':' + String(Math.floor(t || 0) % 60).padStart(2, '0');
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');

let shownView = -1;
let fastView = false;
let libraryHibernated = false;
let activeNav = 'home';
const queues = [[], []];
let activeQueue = prefs.queue === 1 ? 1 : 0;
try {
  const saved = JSON.parse(localStorage.getItem('console-queues') || 'null');
  const lists = Array.isArray(saved) ? saved : [JSON.parse(localStorage.getItem('console-crate') || '[]'), []];
  for (const index of [0, 1]) {
    if (Array.isArray(lists[index])) queues[index] = lists[index].filter(item => item && /^[\w-]{11}$/.test(item.id));
  }
} catch { /* Keep both queues usable if storage is unreadable. */ }
let crate = queues[activeQueue];
function saveCrate(index = activeQueue) {
  localStorage.setItem('console-queues', JSON.stringify(queues));
  const head = queues[index][0];
  send({type:'queue-head', index, head:head ? {id:head.id,title:head.title} : null});
}

// SVG arc helper for rotary EQ knobs (-135 deg to +135 deg around center 20,20, radius 15.5)
const KNOB_R = 15.5;
function polar(deg) {
  const rad = (deg - 90) * Math.PI / 180;
  return (20 + KNOB_R * Math.cos(rad)).toFixed(2) + ' ' + (20 + KNOB_R * Math.sin(rad)).toFixed(2);
}
function arcPath(fromDeg, toDeg) {
  if (Math.abs(toDeg - fromDeg) < 0.5) return '';
  const start = Math.min(fromDeg, toDeg);
  const end = Math.max(fromDeg, toDeg);
  const large = end - start > 180 ? 1 : 0;
  return `M ${polar(start)} A ${KNOB_R} ${KNOB_R} 0 ${large} 1 ${polar(end)}`;
}
const TRACK_PATH = arcPath(-135, 135);

function bandAngle(db) {
  return db < 0 ? (db / 24) * 135 : (db / 12) * 135;
}

function formatDb(db) {
  if (db === 0) return '0';
  return (db > 0 ? '+' : '') + (Number.isInteger(db) ? db : db.toFixed(1));
}

function createEqKnob(deck, bandIndex, shortTag, fullName) {
  const host = document.querySelector(`.eq-col[data-channel="${deck.index}"]`);
  const knob = document.createElement('div');
  knob.className = 'eq-knob';
  knob.setAttribute('role', 'slider');
  knob.setAttribute('tabindex', '0');
  knob.setAttribute('aria-valuemin', '-24');
  knob.setAttribute('aria-valuemax', '12');
  knob.setAttribute('aria-valuenow', '0');
  knob.setAttribute('aria-label', `${fullName} do Deck ${'AB'[deck.index]}`);
  knob.dataset.bandIndex = String(bandIndex);
  knob.dataset.bandLabel = shortTag;
  knob.title = `${fullName} (${shortTag}) · arraste verticalmente ou duplo-clique para 0 dB`;
  knob.innerHTML =
    `<svg class="knob-svg" viewBox="0 0 40 40" aria-hidden="true">` +
      `<path class="knob-track" d="${TRACK_PATH}"></path>` +
      `<path class="knob-arc" d=""></path>` +
      `<circle class="knob-cap" cx="20" cy="20" r="11.2"></circle>` +
      `<line class="knob-pointer" x1="20" y1="10.2" x2="20" y2="16.5"></line>` +
    `</svg>` +
    `<span class="knob-readout"><b class="knob-tag">${shortTag}</b><output class="knob-val">0</output></span>`;

  const arcEl = knob.querySelector('.knob-arc');
  const outEl = knob.querySelector('.knob-val');
  let current = 0;

  const control = {
    get value() { return String(current); },
    set value(next) {
      const num = Number(next);
      current = clamp(Math.round((Number.isFinite(num) ? num : 0) * 2) / 2, -24, 12);
      const deg = bandAngle(current);
      knob.style.setProperty('--turn', deg.toFixed(1) + 'deg');
      knob.setAttribute('aria-valuenow', String(current));
      knob.classList.toggle('is-active', current !== 0);
      arcEl.setAttribute('d', arcPath(0, deg));
      outEl.textContent = formatDb(current);
    },
    oninput: () => mix(deck),
  };

  let drag = null;
  knob.addEventListener('pointerdown', e => {
    knob.setPointerCapture(e.pointerId);
    drag = { y: e.clientY, start: current };
    knob.focus();
  });
  knob.addEventListener('pointermove', e => {
    if (!drag || !knob.hasPointerCapture(e.pointerId)) return;
    control.value = drag.start + (drag.y - e.clientY) * 0.28;
    control.oninput();
  });
  knob.addEventListener('pointerup', () => { drag = null; });
  knob.addEventListener('dblclick', () => {
    control.value = 0;
    control.oninput();
  });
  knob.addEventListener('wheel', e => {
    e.preventDefault();
    control.value = current + (e.deltaY < 0 ? 0.5 : -0.5);
    control.oninput();
  });
  knob.addEventListener('keydown', e => {
    if (['ArrowUp', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      control.value = current + 0.5;
      control.oninput();
    } else if (['ArrowDown', 'ArrowLeft'].includes(e.key)) {
      e.preventDefault();
      control.value = current - 0.5;
      control.oninput();
    } else if (e.key === 'Home' || e.key === '0') {
      e.preventDefault();
      control.value = 0;
      control.oninput();
    }
  });

  host.append(knob);
  return control;
}

const decks = Array.from(document.querySelectorAll('article.deck'), (el, index) => {
  const letter = 'AB'[index];
  el.append($('#deck-tpl').content.cloneNode(true));
  const find = s => el.querySelector(s);
  find('.badge').textContent = 'DECK ' + letter;

  const d = {
    index,
    letter,
    el,
    find,
    id: null,
    time: 0,
    duration: 0,
    playing: false,
    ready: false,
    ended: false,
    cue: 0,
    angle: 0,
    meter: 0,
    scratching: false,
    levels: new Float32Array(112),
    bandInputs: [null, null, null],
  };

  // Visual mixer stacks HI (2) -> MID (1) -> LOW (0), while d.bandInputs preserves [LOW, MID, HI] for DSP & MIDI
  for (const [bandIndex, shortTag, fullName] of [
    [2, 'HI', 'Agudo'],
    [1, 'MID', 'Médio'],
    [0, 'LOW', 'Grave'],
  ]) {
    d.bandInputs[bandIndex] = createEqKnob(d, bandIndex, shortTag, fullName);
  }

  const platter = find('.platter');
  platter.setAttribute('aria-label', 'Jog wheel do Deck ' + letter);
  let lastAngle = 0;
  let remainder = 0;
  function pointerAngle(e) {
    const box = platter.getBoundingClientRect();
    return Math.atan2(e.clientY - box.top - box.height / 2, e.clientX - box.left - box.width / 2);
  }
  platter.onpointerdown = e => {
    platter.setPointerCapture(e.pointerId);
    lastAngle = pointerAngle(e);
    remainder = 0;
    d.scratching = true;
    platter.classList.add('is-scratching');
  };
  platter.onpointermove = e => {
    if (!platter.hasPointerCapture(e.pointerId)) return;
    const next = pointerAngle(e);
    const delta = Math.atan2(Math.sin(next - lastAngle), Math.cos(next - lastAngle));
    lastAngle = next;
    rotatePlatter(d, delta * 180 / Math.PI);
    remainder += delta * 128 / (2 * Math.PI);
    const ticks = Math.trunc(remainder);
    remainder -= ticks;
    if (ticks) wheel(d, ticks, false);
  };
  const endScratch = () => {
    d.scratching = false;
    platter.classList.remove('is-scratching');
  };
  platter.onpointerup = endScratch;
  platter.onpointercancel = endScratch;
  platter.onlostpointercapture = endScratch;
  platter.onkeydown = e => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      wheel(d, e.key === 'ArrowRight' ? 1 : -1, true);
    }
  };

  const viewBtn = find('.view-btn');
  viewBtn.onclick = () => send({ type: 'view', index: shownView === index ? -1 : index });

  const strip = find('.volume');
  d.volume = strip.querySelector('input');
  strip.querySelector('.vol-tag').textContent = letter;
  d.volume.setAttribute('aria-label', 'Volume do Deck ' + letter);
  d.volume.title = `Volume do Deck ${letter} · duplo-clique volta para 80%`;
  d.volume.oninput = () => {
    strip.querySelector('output').value = d.volume.value + '%';
    mix(d);
  };
  d.volume.ondblclick = () => {
    d.volume.value = '80';
    d.volume.oninput();
  };
  document.querySelector(index ? '#strip-b' : '#strip-a').append(strip);

  const autoInput = $(index ? '#auto-b' : '#auto-a');
  autoInput.checked = prefs.auto[index] !== false;
  autoInput.onchange = () => {
    prefs.auto[index] = autoInput.checked;
    if (activeQueue === index && !crate.length) renderCrate();
    save();
    mix(d);
  };

  const playKey = index === 0 ? 'Q' : 'O';
  const cueKey = index === 0 ? 'W' : 'P';
  find('.play').title = `Tocar ou pausar Deck ${letter} (atalho ${playKey})`;
  find('.play').onclick = () => send({ type: 'play', index });
  find('.prev').onclick = () => send({ type: 'previous', index });
  find('.next').onclick = () => send({ type: 'next', index });

  const cueBtn = find('.cue');
  cueBtn.title = `CUE (${cueKey}) · Em pausa marca o ponto; tocando volta ao ponto; Shift+Clique limpa`;
  cueBtn.onclick = e => triggerCue(d, Boolean(e.shiftKey));
  cueBtn.addEventListener('contextmenu', e => {
    e.preventDefault();
    triggerCue(d, true);
  });

  find('.timeline').oninput = e => {
    d.drag = true;
    const ratio = Number(e.target.value) / 1000;
    find('.t-current').textContent = clock(d.duration * ratio);
    find('.wave-box').style.setProperty('--progress', (ratio * 100).toFixed(2) + '%');
  };
  find('.timeline').onchange = e => {
    d.drag = false;
    send({ type: 'seek', index, time: d.duration * Number(e.target.value) / 1000 });
  };

  return d;
});

function rotatePlatter(d, deltaDeg) {
  d.angle = (d.angle + deltaDeg) % 360;
  d.find('.platter').style.setProperty('--angle', d.angle.toFixed(2) + 'deg');
}

function setCue(d, seconds) {
  d.cue = seconds > 0.05 ? seconds : 0;
  const mark = d.find('.cue-mark');
  const cueBtn = d.find('.cue');
  const cueTime = d.find('.cue-time');
  const has = d.cue > 0 && d.duration > 0;
  mark.hidden = !has;
  cueTime.hidden = !d.cue;
  cueBtn.classList.toggle('has-cue', d.cue > 0);
  if (d.cue > 0) {
    cueTime.textContent = clock(d.cue);
    if (d.duration > 0) {
      mark.style.setProperty('--cue-pos', clamp(d.cue / d.duration * 100, 0, 99.5).toFixed(2).replace(/\.?0+$/, '') + '%');
    }
  }
}

function triggerCue(d, clear = false) {
  if (d.find('.cue').disabled) return;
  if (clear) {
    setCue(d, 0);
    return;
  }
  if (d.playing) send({ type: 'seek', index: d.index, time: d.cue });
  else setCue(d, d.time);
}

function syncTransport(d) {
  const canControl = Boolean(d.id) && (d.ready || d.ended);
  for (const sel of ['.play', '.cue', '.prev', '.next', '.timeline']) {
    d.find(sel).disabled = !canControl;
  }
  d.find('.view-btn').disabled = !d.id;
}

function mix(d) {
  const angle = Number($('#cross').value) * Math.PI / 200;
  const gain = Number(d.volume.value) / 100 * (d.index ? Math.sin(angle) : Math.cos(angle));
  send({
    type: 'mix',
    index: d.index,
    gain,
    bands: d.bandInputs.map(s => Number(s.value)),
    auto: prefs.auto[d.index] !== false,
  });
}

$('#plugins').onclick = () => send({ type: 'plugins' });
$('#cross').oninput = () => decks.forEach(mix);
$('#cross').ondblclick = () => {
  $('#cross').value = '50';
  $('#cross').oninput();
};

function drawWave(d) {
  const cv = d.find('canvas');
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round((cv.clientWidth || 300) * dpr));
  const h = Math.max(1, Math.round((cv.clientHeight || 38) * dpr));
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  const c = cv.getContext('2d');
  c.clearRect(0, 0, w, h);

  // Subtle center zero-line
  c.fillStyle = '#1b2430';
  c.fillRect(0, Math.floor(h / 2), w, Math.max(1, Math.round(dpr)));

  const barColor = d.index ? '#22d3ee' : '#ff9f1c';
  const dimColor = d.index ? 'rgba(34, 211, 238, 0.28)' : 'rgba(255, 159, 28, 0.28)';
  const step = w / d.levels.length;
  const barW = Math.max(dpr, step - dpr * 0.9);

  for (let i = 0; i < d.levels.length; i++) {
    const v = d.levels[i];
    const barH = Math.max(dpr * 1.4, v * (h * 0.86));
    c.fillStyle = v > 0.03 ? barColor : dimColor;
    c.fillRect(i * step, (h - barH) / 2, barW, barH);
  }
}

function updateMeterDom(d) {
  const el = d.meterElement ??= document.querySelector(`.meter-col[data-meter="${d.index}"] i`);
  if (el) el.style.clipPath = 'inset(' + (100 - clamp(d.meter * 100, 0, 100)).toFixed(1) + '% 0 0)';
}

function levels(d, peak) {
  const norm = Math.min(1, Math.sqrt(peak || 0));
  d.levels.copyWithin(0, 1);
  d.levels[d.levels.length - 1] = norm;
  d.meter = Math.max(norm, d.meter * 0.72);
  drawWave(d);
  updateMeterDom(d);
  ensureAnimLoop();
}

let animFrame = null;
let lastFrameTime = 0;
function animTick(now) {
  animFrame = null;
  const dt = lastFrameTime ? Math.min(0.1, (now - lastFrameTime) / 1000) : 0.016;
  lastFrameTime = now;
  let active = false;

  for (const d of decks) {
    if (d.playing && !d.scratching && !reducedMotion?.matches) {
      rotatePlatter(d, dt * 200);
      active = true;
    }
    if (!d.playing && d.meter > 0) {
      d.meter = d.meter <= 0.006 ? 0 : Math.max(0, d.meter - dt * 1.6);
      updateMeterDom(d);
      if (d.meter > 0) active = true;
    }
  }

  if (active) animFrame = window.requestAnimationFrame(animTick);
  else lastFrameTime = 0;
}
function ensureAnimLoop() {
  if (!animFrame && typeof window.requestAnimationFrame === 'function') {
    animFrame = window.requestAnimationFrame(animTick);
  }
}

function identity(d, id, title) {
  if (!id || d.id === id) return;
  clearTimeout(d.release);
  clearTimeout(d.timer);
  d.timer = null;
  d.pendingTime = undefined;
  d.lastTick = 0;
  d.id = id;
  d.ready = false;
  d.ended = false;
  d.levels.fill(0);
  setCue(d, 0);
  d.find('.cover').style.backgroundImage = `url("https://i.ytimg.com/vi/${id}/mqdefault.jpg")`;
  d.find('h1').textContent = title || 'Carregando…';
  d.find('h1').title = title || '';
  drawWave(d);
}

consoleDJ.on('loaded', ({ index, id, title }) => {
  const d = decks[index];
  clearTimeout(d.timer);
  d.timer = null;
  d.pendingTime = undefined;
  d.id = null;
  d.playing = false;
  if (activeQueue === index) syncQueuePlay();
  d.meter = 0;
  updateMeterDom(d);
  d.find('.timeline').value = '0';
  d.find('.wave-box').style.setProperty('--progress', '0%');
  d.el.classList.remove('on-air', 'is-ready', 'is-fault');
  identity(d, id, title);
  d.find('.state').textContent = 'CARREGANDO';
  d.find('small').textContent = 'YouTube Music';
  syncTransport(d);
  mix(d);
});

consoleDJ.on('state', s => {
  const d = decks[s.index];
  if (s.error && !s.id) {
    d.el.classList.add('is-fault');
    d.find('.state').textContent = s.error;
    syncTransport(d);
    return;
  }
  const prevDuration = d.duration;
  identity(d, s.id, s.title);
  d.time = s.time || 0;
  d.duration = s.duration || 0;
  const changed = d.playing !== Boolean(s.playing);
  d.playing = Boolean(s.playing);
  d.ready = Boolean(s.ready);
  d.ended = Boolean(s.ended);

  if (s.title) {
    d.find('h1').textContent = s.title;
    d.find('h1').title = s.artist ? `${s.title} — ${s.artist}` : s.title;
  }
  d.find('small').textContent = s.artist || 'YouTube Music';
  d.el.classList.toggle('on-air', d.playing);
  d.el.classList.toggle('is-ready', d.ready && !s.error);
  d.el.classList.toggle('is-fault', Boolean(s.error));

  d.find('.state').textContent = s.error
    || (s.ad ? 'ANÚNCIO' : d.playing ? 'NO AR' : d.ended ? 'ENCERRADO' : d.ready ? 'PRONTO' : 'CARREGANDO');
  d.find('.play-label').textContent = d.playing ? 'Pausar' : 'Tocar';
  syncTransport(d);

  if (d.cue > 0 && d.duration !== prevDuration) setCue(d, d.cue);

  if (!d.drag) {
    d.find('.t-current').textContent = clock(d.time);
    const progress = d.duration ? clamp(d.time / d.duration, 0, 1) : 0;
    d.find('.timeline').value = String(Math.round(progress * 1000));
    d.find('.wave-box').style.setProperty('--progress', (progress * 100).toFixed(2) + '%');
  }
  d.find('.t-duration').textContent = clock(d.duration);
  if (changed && activeQueue === d.index) syncQueuePlay();
  if (picker.open && (changed || s.title !== d.pickerTitle)) refreshChoices();
  levels(d, s.peak);
});

consoleDJ.on('fault', ({ index, text }) => {
  const d = decks[index];
  d.playing = false;
  if (activeQueue === index) syncQueuePlay();
  d.ready = false;
  d.ended = false;
  d.meter = 0;
  updateMeterDom(d);
  d.el.classList.remove('on-air', 'is-ready');
  d.el.classList.add('is-fault');
  d.find('.play-label').textContent = 'Tocar';
  d.find('.state').textContent = text;
  if (picker.open) refreshChoices();
  syncTransport(d);
});

consoleDJ.on('library-error', () => {
  $('#query').placeholder = 'Falha de conexão com o YouTube Music. Tente buscar novamente.';
});

function syncNavTabs() {
  const inDeck = shownView !== -1;
  const inFast = !inDeck && fastView;
  const homeBtn = $('#home');
  homeBtn.classList.toggle('is-back', inDeck);
  homeBtn.classList.toggle('is-active', !inDeck && !inFast && activeNav === 'home');
  $('#saved').classList.toggle('is-active', !inDeck && !inFast && activeNav === 'saved');
  $('#tab-fast').classList.toggle('is-active', inFast);
  $('#home-label').textContent = inDeck ? (fastView ? 'Voltar à busca' : 'Voltar ao YTM') : 'Explorar YTM';

  $('#fast-panel').hidden = !inFast;
  $('#catalog').hidden = inFast;

  const hibBtn = $('#hibernate-ytm');
  hibBtn.setAttribute('aria-pressed', libraryHibernated ? 'true' : 'false');
  hibBtn.textContent = libraryHibernated ? 'YTM suspenso · Reativar' : 'Suspender YTM';

  const badge = $('#view-badge');
  badge.hidden = !inDeck;
  if (inDeck) {
    badge.textContent = 'PLAYER · DECK ' + 'AB'[shownView];
    badge.style.setProperty('--accent', shownView ? 'var(--deck-b)' : 'var(--deck-a)');
  }

  for (const d of decks) {
    const active = shownView === d.index;
    const btn = d.find('.view-btn');
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    d.find('.view-label').textContent = active ? 'Fechar player' : 'Ver player';
  }
}

consoleDJ.on('view', ({ index, fast, hibernated }) => {
  shownView = index;
  if (typeof fast === 'boolean') fastView = fast;
  if (typeof hibernated === 'boolean') libraryHibernated = hibernated;
  syncNavTabs();
  bounds();
});

$('#sensitivity').value = String([12, 32, 64].includes(Number(prefs.secondsPerTurn)) ? Number(prefs.secondsPerTurn) : 32);
$('#sensitivity').onchange = () => {
  prefs.secondsPerTurn = Number($('#sensitivity').value);
  save();
};

$('#wheel').value = ['both', 'time', 'scratch', 'off'].includes(prefs.wheel) ? prefs.wheel : 'both';
$('#wheel').onchange = () => {
  for (const d of decks) {
    clearTimeout(d.timer);
    clearTimeout(d.release);
    d.timer = null;
    d.pendingTime = undefined;
  }
  prefs.wheel = $('#wheel').value;
  save();
};

$('#protect').checked = prefs.protect !== false;
$('#choose').checked = Boolean(prefs.choose);
$('#target').value = String(prefs.index || 0);
function updatePrefs() {
  prefs.protect = $('#protect').checked;
  prefs.choose = $('#choose').checked;
  prefs.index = Number($('#target').value);
  $('#target').disabled = prefs.choose;
  send({ type: 'prefs', ...prefs });
  save();
}
$('#protect').onchange = $('#choose').onchange = $('#target').onchange = updatePrefs;
updatePrefs();

const queryInput = $('#query');
const clearBtn = $('#clear-query');
queryInput.oninput = () => {
  clearBtn.hidden = !queryInput.value.length;
};
clearBtn.onclick = () => {
  queryInput.value = '';
  clearBtn.hidden = true;
  queryInput.focus();
};

function thumbUrl(item) {
  return item.thumb || `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`;
}

function addToCrate(item, index) {
  const list = queues[index];
  if (!item || !list || !/^[\w-]{11}$/.test(item.id) || list.some(entry => entry.id === item.id)) return;
  list.push({id:item.id,title:String(item.title || 'Faixa'),subtitle:item.subtitle,thumb:item.thumb});
}

consoleDJ.on('legacy-queue', items => {
  if (localStorage.getItem('prep-imported')) return;
  for (const item of items) addToCrate(item, 0);
  saveCrate(0);
  localStorage.setItem('prep-imported','1');
  renderCrate();
});
function selectQueue(index) {
  activeQueue = prefs.queue = index;
  crate = queues[index];
  save();
  renderCrate();
}
consoleDJ.on('prepare', item => {
  const index = item.index === 1 ? 1 : 0;
  addToCrate(item, index);
  saveCrate(index);
  selectQueue(index);
});
consoleDJ.on('queue-started', ({index,id}) => {
  const list = queues[index];
  const position = list.findIndex(item => item.id === id);
  if (position < 0) return;
  list.splice(position,1);
  saveCrate(index);
  renderCrate();
  if (picker.open && queueChoice) refreshChoices();
});
$('#queue-a').onclick = () => selectQueue(0);
$('#queue-b').onclick = () => selectQueue(1);
$('#play-queue').onclick = () => send({type:'start-queue',index:activeQueue});
function syncQueuePlay() {
  const button = $('#play-queue');
  button.hidden = !crate.length;
  button.disabled = decks[activeQueue].playing;
  button.textContent = button.disabled ? 'A seguir' : 'Tocar fila';
  button.title = button.disabled ? 'A fila começa ao terminar a faixa atual' : 'Iniciar a fila no Deck ' + 'AB'[activeQueue];
}
function addLabel(id) {
  const labels = ['A','B'].filter((_,index) => queues[index].some(item => item.id === id));
  return labels.length ? 'Na fila ' + labels.join('/') : '+ Fila';
}

function syncMoveButtons(row, index) {
  row.querySelector('.move-up').disabled = index === 0;
  row.querySelector('.move-down').disabled = index === crate.length - 1;
}

function renderCrate() {
  syncQueuePlay();
  for (const [index, selector] of ['#queue-a','#queue-b'].entries()) {
    const tab = $(selector);
    tab.setAttribute('aria-pressed', String(activeQueue === index));
    tab.querySelector('span').textContent = String(queues[index].length);
  }
  for (const btn of document.querySelectorAll('.crate-add')) btn.textContent = addLabel(btn.dataset.id);
  const list = $('#crate-list');
  const countBadge = $('#crate-count');
  const clearCrateBtn = $('#clear-crate');
  const total = queues[0].length + queues[1].length;
  countBadge.hidden = total === 0;
  countBadge.textContent = String(total);
  clearCrateBtn.hidden = crate.length === 0;
  list.replaceChildren();

  if (!crate.length) {
    const empty = document.createElement('div');
    empty.className = 'fast-empty';
    empty.textContent = 'Fila ' + 'AB'[activeQueue] + ' vazia. Use “+ Fila” para escolher o deck. ' +
      (prefs.auto[activeQueue] !== false ? 'Sem faixas na fila, o YouTube Music continua com recomendações.' : 'As recomendações estão desativadas neste deck.');
    list.append(empty);
    return;
  }

  for (const [position, item] of crate.entries()) {
    const row = document.createElement('div');
    row.className = 'crate-row';
    row.setAttribute('role', 'listitem');
    const img = document.createElement('img');
    img.className = 'row-thumb';
    img.alt = '';
    img.src = thumbUrl(item);

    const meta = document.createElement('div');
    meta.className = 'row-meta';
    const titleEl = document.createElement('b');
    titleEl.textContent = item.title;
    const subEl = document.createElement('small');
    subEl.textContent = item.subtitle || 'YouTube Music';
    meta.append(titleEl, subEl);
    meta.onclick = () => send({ type: 'load-direct', id: item.id, title: item.title });

    img.onclick = meta.onclick;
    img.style.cursor = 'pointer';
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    for (const [idx, cls, lbl] of [[0, 'load-a', 'A'], [1, 'load-b', 'B']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = cls;
      btn.textContent = lbl;
      btn.title = 'Carregar no Deck ' + lbl;
      btn.onclick = () => send({ type: 'load-direct', id: item.id, title: item.title, index: idx });
      actions.append(btn);
    }
    for (const delta of [-1, 1]) {
      const move = document.createElement('button');
      move.type = 'button';
      move.className = delta < 0 ? 'move-up' : 'move-down';
      move.textContent = delta < 0 ? '↑' : '↓';
      move.title = (delta < 0 ? 'Subir' : 'Descer') + ' na fila · ' + item.title;
      move.setAttribute('aria-label', move.title);
      move.onclick = () => {
        const from = crate.indexOf(item);
        const next = from + delta;
        if (from < 0 || next < 0 || next >= crate.length) return;
        const neighbor = list.children[next];
        [crate[from], crate[next]] = [crate[next], crate[from]];
        if (delta < 0) list.insertBefore(row, neighbor);
        else list.insertBefore(neighbor, row);
        syncMoveButtons(row, next);
        syncMoveButtons(neighbor, from);
        saveCrate();
        (move.disabled ? row.querySelector(delta < 0 ? '.move-down' : '.move-up') : move).focus();
        row.scrollIntoView?.({block:'nearest'});
      };
      actions.append(move);
    }
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'crate-del';
    del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-close"></use></svg>';
    del.title = 'Remover da fila';
    del.setAttribute('aria-label', 'Remover da fila');
    del.onclick = () => {
      crate.splice(crate.indexOf(item), 1);
      saveCrate();
      renderCrate();
    };
    actions.append(del);
    row.append(img, meta, actions);
    syncMoveButtons(row, position);
    list.append(row);
  }
}

function renderSearchResults(items, emptyText) {
  const list = $('#fast-results');
  list.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'fast-empty';
    empty.textContent = emptyText;
    list.append(empty);
    return;
  }
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'fast-row';
    const img = document.createElement('img');
    img.className = 'row-thumb';
    img.alt = '';
    img.src = thumbUrl(item);

    const meta = document.createElement('div');
    meta.className = 'row-meta';
    const titleEl = document.createElement('b');
    titleEl.textContent = item.title;
    const subEl = document.createElement('small');
    subEl.textContent = item.subtitle || 'YouTube Music';
    meta.append(titleEl, subEl);
    meta.onclick = () => send({ type: 'load-direct', id: item.id, title: item.title });

    img.onclick = meta.onclick;
    img.style.cursor = 'pointer';
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'crate-add';
    addBtn.dataset.id = item.id;
    addBtn.textContent = addLabel(item.id);
    addBtn.title = 'Escolher fila do Deck A ou B';
    addBtn.onclick = () => send({type:'load-direct',prepare:true,id:item.id,title:item.title,subtitle:item.subtitle,thumb:item.thumb});
    actions.append(addBtn);

    for (const [idx, cls, lbl] of [[0, 'load-a', 'A'], [1, 'load-b', 'B']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = cls;
      btn.textContent = lbl;
      btn.title = 'Carregar no Deck ' + lbl;
      btn.onclick = () => send({ type: 'load-direct', id: item.id, title: item.title, index: idx });
      actions.append(btn);
    }
    row.append(img, meta, actions);
    list.append(row);
  }
}

consoleDJ.on('search-results', ({ query, results = [], error }) => {
  if (error) {
    $('#fast-status').textContent = error;
    renderSearchResults([], error);
    return;
  }
  $('#fast-status').textContent = query
    ? `Resultados para "${query}" (${results.length})`
    : 'Busca Instantânea';
  renderSearchResults(results, query ? 'Nenhuma faixa encontrada para essa busca.' : 'Digite o nome da música ou artista na barra acima.');
});

$('#clear-crate').onclick = () => {
  crate.length = 0;
  saveCrate();
  renderCrate();
};

$('#hibernate-ytm').onclick = () => {
  send({ type: 'hibernate-library', hibernate: !libraryHibernated });
};

$('#tab-fast').onclick = () => {
  fastView = true;
  shownView = -1;
  syncNavTabs();
  send({ type: 'library-mode', fast: true });
};

$('#search-form').onsubmit = e => {
  e.preventDefault();
  const q = queryInput.value.trim();
  fastView = true;
  shownView = -1;
  syncNavTabs();
  if (!q) {
    send({ type: 'library-mode', fast: true });
    return;
  }
  $('#fast-status').textContent = `Buscando "${q}"…`;
  send({ type: 'fast-search', query: q });
};

$('#home').onclick = () => {
  if (shownView !== -1) {
    send({ type: 'view', index: -1, fast: fastView });
  } else {
    fastView = false;
    activeNav = 'home';
    syncNavTabs();
    send({ type: 'browse' });
  }
};

$('#saved').onclick = () => {
  fastView = false;
  activeNav = 'saved';
  syncNavTabs();
  send({ type: 'browse', library: true });
};

saveCrate(0);
saveCrate(1);
renderCrate();
renderSearchResults([], 'Busque uma música ou artista na barra acima.');

function setSettings(open) {
  $('#settings').hidden = !open;
  $('#workspace').hidden = open;
  $('#tab-desk').setAttribute('aria-pressed', String(!open));
  $('#tab-settings').setAttribute('aria-pressed', String(open));
  send({ type: 'settings', open });
  if (!open) {
    bounds();
    decks.forEach(drawWave);
  }
}
$('#tab-settings').onclick = () => setSettings(true);
$('#tab-desk').onclick = () => setSettings(false);

function bounds() {
  if (!$('#settings').hidden || $('#catalog').hidden) return;
  const { x, y, width, height } = $('#catalog').getBoundingClientRect();
  send({ type: 'bounds', rect: { x, y, width, height } });
}
new ResizeObserver(() => {
  bounds();
  decks.forEach(drawWave);
}).observe($('#catalog'));
window.addEventListener('resize', () => {
  bounds();
  decks.forEach(drawWave);
});
bounds();
decks.forEach(drawWave);

function wheel(d, ticks, rotateVisual = true) {
  if (!ticks) return;
  if (rotateVisual) rotatePlatter(d, ticks * 360 / 128);
  if (!d.duration || prefs.wheel === 'off') return;

  const now = performance.now();
  const gap = Math.min(150, Math.max(5, now - (d.lastTick || now - 100)));
  d.lastTick = now;
  const speed = ticks * 14.063 / gap;
  const scratching = prefs.wheel === 'scratch' || (prefs.wheel === 'both' && Math.abs(speed) >= 0.85);
  if (scratching) {
    send({ type: 'scratch', index: d.index, speed: Math.sign(speed) * Math.min(4, Math.max(0.3, Math.abs(speed))) });
  }
  if (prefs.wheel === 'scratch') return;

  d.pendingTime = clamp((d.pendingTime ?? d.time) + ticks * Number($('#sensitivity').value) / 128, 0, d.duration);
  clearTimeout(d.release);
  const seek = () => {
    d.timer = null;
    send({ type: 'seek', index: d.index, time: d.pendingTime });
  };
  if (scratching) {
    clearTimeout(d.timer);
    d.timer = null;
  } else if (!d.timer) {
    d.timer = setTimeout(seek, 90);
  }
  d.release = setTimeout(() => {
    clearTimeout(d.timer);
    seek();
    d.pendingTime = undefined;
  }, 180);
}

function midi({ data: [s, key, v] }) {
  if ((s & 240) === 144 && v) {
    if ([22, 48].includes(key)) decks[Number(key === 48)].find('.play').click();
    if ([21, 47].includes(key)) decks[Number(key === 47)].find('.cue').click();
  }
  if ((s & 240) !== 176) return;
  if (key === 50 || key === 51) {
    wheel(decks[key - 50], v > 64 ? v - 128 : v, true);
    return;
  }
  let slider;
  let value;
  if ((key >= 55 && key <= 57) || (key >= 60 && key <= 62)) {
    const b = key >= 60;
    slider = decks[Number(b)].bandInputs[(b ? 62 : 57) - key];
    value = Math.round((v < 64 ? (v - 64) * 24 / 64 : (v - 64) * 12 / 63) * 2) / 2;
  } else {
    slider = ({ 54: decks[0].volume, 58: $('#cross'), 59: decks[1].volume })[key];
    value = Math.round(v * 100 / 127);
  }
  if (slider) {
    slider.value = value;
    slider.oninput();
  }
}

let connecting = false;
let midiAccess;
async function connectMidi() {
  if (connecting) return;
  connecting = true;
  try {
    const access = (midiAccess ??= await navigator.requestMIDIAccess());
    const bind = () => {
      const inputs = [...access.inputs.values()].filter(p => p.state === 'connected' && /instinct/i.test(p.name));
      inputs.forEach(p => { p.onmidimessage = midi; });
      const connected = inputs.length > 0;
      $('#midi-pill').classList.toggle('is-connected', connected);
      $('#device').textContent = inputs[0]?.name || 'Mouse · Sem MIDI USB';
      $('#midi-detail').textContent = inputs[0]?.name || 'Nenhuma controladora conectada';
      $('#midi-label').textContent = connected ? 'Reconectar MIDI' : 'Detectar MIDI';
    };
    access.onstatechange = bind;
    bind();
  } catch {
    $('#midi-pill').classList.remove('is-connected');
    $('#device').textContent = 'MIDI indisponível';
    $('#midi-detail').textContent = 'Falha ao acessar a controladora. Tente detectar novamente.';
  } finally {
    connecting = false;
  }
}
$('#midi').onclick = connectMidi;
connectMidi();

const picker = $('#pick');
let choiceRequest, queueChoice;
consoleDJ.on('choose-track', song => {
  choiceRequest = song.request;
  queueChoice = song.prepare ? song : null;
  picker.querySelector('img').src = `https://i.ytimg.com/vi/${song.id}/mqdefault.jpg`;
  picker.querySelector('strong').textContent = song.title;
  refreshChoices();
  picker.returnValue = '';
  if (!picker.open) picker.showModal();
});
function refreshChoices() {
  $('#pick-title').textContent = queueChoice ? 'Adicionar a qual fila?' : prefs.protect && decks.every(d => d.playing)
    ? 'Os dois decks estão protegidos' : 'Carregar em qual deck?';
  for (const [index, button] of [...picker.querySelectorAll('form button')].entries()) {
    const deck = decks[index];
    deck.pickerTitle = deck.find('h1').textContent;
    if (queueChoice) {
      const list = queues[index];
      button.disabled = list.some(item => item.id === queueChoice.id);
      button.querySelector('span').textContent = list.length ? list.length + (list.length === 1 ? ' faixa' : ' faixas') : 'Fila vazia';
      button.querySelector('small').textContent = button.disabled ? 'Já está nesta fila' : list.length ? 'Adicionar ao final' : 'Adicionar como próxima';
      continue;
    }
    button.disabled = prefs.protect && deck.playing;
    button.querySelector('span').textContent = deck.id ? deck.pickerTitle : 'Deck vazio';
    button.querySelector('small').textContent = deck.playing
      ? (button.disabled ? 'Protegido · pause para trocar' : 'NO AR · substituir faixa')
      : deck.id ? 'Substituir faixa carregada' : 'Carregar faixa agora';
  }
}
$('#dismiss').onclick = () => picker.close('');
picker.addEventListener('click', e => {
  if (e.target !== picker) return;
  if (typeof e.clientX === 'number' && typeof e.clientY === 'number') {
    const r = picker.getBoundingClientRect();
    const right = r.right ?? (r.left + r.width);
    const bottom = r.bottom ?? (r.top + r.height);
    if (e.clientX >= r.left && e.clientX <= right && e.clientY >= r.top && e.clientY <= bottom) return;
  }
  picker.close('');
});
picker.addEventListener('close', () => {
  send({
    type: 'resolve-choice',
    request: choiceRequest,
    index: ['0', '1'].includes(picker.returnValue) ? Number(picker.returnValue) : -1,
  });
});

// Keyboard shortcuts for mouse/laptop DJing (disabled inside text fields/selects and open modal)
const NON_TEXT_INPUTS = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset']);
function isTextEntry(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName === 'INPUT') {
    const t = String(el.type || el.getAttribute?.('type') || 'text').toLowerCase();
    return !NON_TEXT_INPUTS.has(t);
  }
  return false;
}

window.addEventListener('keydown', e => {
  if (e.ctrlKey || e.altKey || e.metaKey || picker.open) return;
  if (!$('#settings').hidden) {
    if (e.key === 'Escape') {
      setSettings(false);
      $('#tab-desk').focus();
    }
    return;
  }
  const active = document.activeElement;
  const target = e.target || active;
  if ([active, target].some(isTextEntry)) return;

  const key = (e.key || '').toLowerCase();
  if (key === 'q') {
    if (e.repeat) return;
    e.preventDefault?.();
    decks[0].find('.play').click();
  } else if (key === 'w') {
    if (e.repeat) return;
    e.preventDefault?.();
    triggerCue(decks[0], Boolean(e.shiftKey));
  } else if (key === 'o') {
    if (e.repeat) return;
    e.preventDefault?.();
    decks[1].find('.play').click();
  } else if (key === 'p') {
    if (e.repeat) return;
    e.preventDefault?.();
    triggerCue(decks[1], Boolean(e.shiftKey));
  } else if (key === '[' || key === ']' || key === '\\') {
    e.preventDefault?.();
    const cross = $('#cross');
    cross.value = key === '\\' ? '50' : String(clamp(Number(cross.value) + (key === ']' ? 5 : -5), 0, 100));
    cross.oninput();
  }
});
