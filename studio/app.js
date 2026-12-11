"use strict";
const q = selector => document.querySelector(selector);
const stations = [
  {name: "Pulso", genre: "Bumbo · 120 BPM", url: "pulso.wav", loop: true},
  {name: "Contratempo", genre: "Sintetizador · 120 BPM", url: "contratempo.wav", loop: true}
];
let ytLoader;
function youtubeAPI() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!ytLoader) ytLoader = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => { clearTimeout(timer); script.remove(); ytLoader = null; reject(new Error("YouTube indisponível. Tente carregar o link novamente.")); };
    const timer = setTimeout(fail, 15000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(timer); resolve(window.YT); };
    script.onerror = fail;
    script.src = "https://www.youtube.com/iframe_api";
    document.head.append(script);
  });
  return ytLoader;
}
function parseSource(value) {
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("Use um link HTTP ou HTTPS.");
  if (/^(?:(?:www|music|m)\.)?youtube\.com$/.test(url.hostname) || url.hostname === "youtu.be") {
    const id = url.hostname === "youtu.be" ? url.pathname.slice(1) : url.searchParams.get("v") || url.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1];
    if (!/^[\w-]{11}$/.test(id || "")) throw new Error("Cole o link de uma faixa ou de um vídeo específico.");
    return {name: "Vídeo do YouTube", id};
  }
  return {name: url.hostname, url: url.href};
}
class Deck {
  constructor(index) {
    this.index = index;
    this.el = q("#deck").content.firstElementChild.cloneNode(true);
    q("#decks").append(this.el);
    this.find(".letter").textContent = "DECK " + "AB"[index];
    this.find(".volume").oninput = () => this.mix();
    this.find(".play").onclick = () => this.toggle();
    this.disc = this.find(".disc");
    this.load(stations[index]);
  }
  find(selector) { return this.el.querySelector(selector); }
  status(message, playing = false) {
    this.find(".state").textContent = message;
    this.el.classList.toggle("on", playing);
    this.find(".play").textContent = playing ? "Ⅱ Pausar" : "▶ Tocar";
  }
  mix() {
    const angle = Number(q("#cross").value) / 100 * Math.PI / 2;
    const gain = Number(this.find(".volume").value) / 100 * (this.index ? Math.sin(angle) : Math.cos(angle));
    this.find(".level").textContent = this.find(".volume").value + "%";
    if (this.audio) this.audio.volume = gain < 1e-8 ? 0 : gain;
    if (this.ready) this.player.setVolume(Math.round(gain * 100));
  }
  async load(source) {
    const token = this.token = Symbol();
    this.ready = false;
    this.player?.destroy();
    this.player = null;
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
      this.audio = null;
    }
    const stage = this.find(".stage");
    stage.replaceChildren(this.disc);
    this.find(".title").textContent = source.name;
    this.status("Em espera");
    this.find(".play").disabled = false;
    if (!source.id) {
      const audio = this.audio = new Audio();
      audio.preload = source.loop ? "auto" : "metadata";
      audio.loop = Boolean(source.loop);
      audio.src = source.url;
      for (const [event, message, playing] of [
        ["playing","Tocando",true], ["pause","Pausado",false], ["ended","Encerrado",false],
        ["waiting","Carregando…",true], ["error","Áudio indisponível. Confira o link.",false]
      ]) audio.addEventListener(event, () => { if (this.token === token) this.status(message, playing); });
      this.mix();
      return;
    }
    this.status("Carregando YouTube…");
    this.find(".play").disabled = true;
    try {
      const api = await youtubeAPI();
      if (this.token !== token) return;
      const target = document.createElement("div");
      stage.replaceChildren(target);
      const timeout = setTimeout(() => {
        if (this.token === token && !this.ready) this.status("Player indisponível. Recarregue o link.");
      }, 18000);
      this.player = new api.Player(target, {videoId: source.id, playerVars: {playsinline: 1, origin: location.origin}, events: {
        onReady: () => {
          clearTimeout(timeout);
          if (this.token !== token) return;
          this.ready = true;
          this.find(".play").disabled = false;
          this.mix();
          this.status("Pronto");
        },
        onStateChange: ({data, target}) => {
          if (this.token !== token) return;
          this.find(".title").textContent = target.getVideoData()?.title || source.name;
          this.status(({"1":"Tocando","2":"Pausado","3":"Carregando…","0":"Encerrado"})[data] || "Pronto", data === 1 || data === 3);
        },
        onAutoplayBlocked: () => { if (this.token === token) this.status("Clique em tocar no vídeo."); },
        onError: ({data}) => { clearTimeout(timeout); if (this.token === token) this.status("Vídeo indisponível (" + data + "). Tente outro link."); }
      }});
    } catch (error) { if (this.token === token) this.status(error.message); }
  }
  async toggle() {
    const audio = this.audio;
    if (audio) {
      if (!audio.paused) return audio.pause();
      try { await audio.play(); } catch (error) {
        if (this.audio === audio && error.name !== "AbortError") this.status("Falha ao tocar. Confira a conexão e o link.");
      }
    } else if (this.ready) {
      if ([1,3].includes(this.player.getPlayerState())) this.player.pauseVideo();
      else this.player.playVideo();
    }
  }
}
const decks = [new Deck(0), new Deck(1)];
q("#cross").oninput = () => decks.forEach(deck => deck.mix());
q("#source").onsubmit = event => {
  event.preventDefault();
  try {
    const source = parseSource(q("#link").value.trim());
    decks[Number(q("#dest").value)].load(source);
    q("#notice").textContent = "Fonte selecionada no " + q("#dest").selectedOptions[0].text + ".";
  } catch (error) { q("#notice").textContent = error.message; }
};
for (const station of stations) {
  const row = document.createElement("div");
  row.className = "station";
  row.innerHTML = "<span><strong></strong><small></small></span>";
  row.querySelector("strong").textContent = station.name;
  row.querySelector("small").textContent = station.genre;
  for (const deck of decks) {
    const button = document.createElement("button");
    button.textContent = "Deck " + "AB"[deck.index];
    button.onclick = () => deck.load(station);
    row.append(button);
  }
  q("#stations").append(row);
}
function midiMessage({data: [status, control, value]}) {
  const type = status & 0xf0;
  if (type === 0x90 && value && [0x16,0x30].includes(control)) decks[Number(control === 0x30)].toggle();
  if (type !== 0xb0) return;
  const slider = new Map([[0x36,decks[0].find(".volume")],[0x3b,decks[1].find(".volume")],[0x3a,q("#cross")]]).get(control);
  if (slider) {
    slider.value = Math.round(value / 127 * 100);
    slider.oninput();
  }
}
q("#connect").onclick = async () => {
  try {
    if (!navigator.requestMIDIAccess) throw new Error("Abra o app no Edge ou Chrome para usar MIDI.");
    const access = await navigator.requestMIDIAccess();
    const sync = () => {
      const inputs = [...access.inputs.values()].filter(port => port.state === "connected" && /instinct/i.test(port.name));
      for (const input of inputs) input.onmidimessage = midiMessage;
      q("#midi").textContent = inputs.length ? "● " + inputs[0].name : "Conecte a Instinct por USB e confira o driver Hercules.";
    };
    access.onstatechange = sync;
    sync();
  } catch (error) { q("#midi").textContent = error.name === "NotAllowedError" ? "Permita o acesso MIDI no navegador." : error.message; }
};


q("#plugins").onclick = async () => {
  try {
    const response = await fetch("/abrir-plugins", {method: "POST"});
    if (!response.ok) throw new Error();
    q("#notice").textContent = "MuMusic DJ aberto. Use o menu Plugins na janela do aplicativo.";
  } catch {
    q("#notice").textContent = "Feche o servidor anterior e use Abrir DJ.cmd para iniciar a versão com plugins.";
  }
};
