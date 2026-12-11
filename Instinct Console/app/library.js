(() => {
  if (window.__instinctLibraryInstalled) return;
  window.__instinctLibraryInstalled = true;

  const rows = 'ytmusic-responsive-list-item-renderer,ytmusic-two-row-item-renderer,ytmusic-playlist-panel-video-renderer,ytmusic-card-shelf-renderer';
  const palette = [
    { label: 'A', accent: '#ff9f1c', bg: '#19140d', border: '#6b4816' },
    { label: 'B', accent: '#22d3ee', bg: '#0c181d', border: '#175666' },
  ];

  // Keep the 3rd view strictly as a browsing catalog (never show internal player bar or fullscreen video overlay)
  const rootStyleHost = document.head || document.documentElement;
  if (rootStyleHost) {
    const hidePlayerStyle = document.createElement('style');
    hidePlayerStyle.textContent = 'ytmusic-player-bar, ytmusic-player-page, ytmusic-player { display: none !important; }';
    rootStyleHost.append(hidePlayerStyle);
  }

  const validId = id => (typeof id === 'string' && /^[\w-]{11}$/.test(id) ? id : '');

  function idFromHref(href) {
    if (!href || !String(href).includes('watch?')) return '';
    try {
      return validId(new URL(href, 'https://music.youtube.com').searchParams.get('v'));
    } catch {
      return '';
    }
  }

  function idFromData(data) {
    if (!data || typeof data !== 'object') return '';
    return validId(
      data.watchEndpoint?.videoId
      || data.command?.watchEndpoint?.videoId
      || data.navigationEndpoint?.watchEndpoint?.videoId
      || data.playNavigationEndpoint?.watchEndpoint?.videoId
      || data.onTap?.watchEndpoint?.videoId
      || data.playlistItemData?.videoId
      || data.videoId
      || data.title?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId
      || data.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId
      || data.buttons?.[0]?.buttonRenderer?.command?.watchEndpoint?.videoId
      || data.buttons?.[0]?.buttonRenderer?.navigationEndpoint?.watchEndpoint?.videoId
    );
  }

  function titleFromRow(row, link) {
    const fromData = row?.data?.title?.runs?.map(r => r.text).join('')?.trim();
    if (fromData) return fromData;
    const fromLink = link?.textContent?.trim();
    if (fromLink) return fromLink;
    const heading = [...(row?.querySelectorAll?.('#title,.title,yt-formatted-string.title') || [])]
      .find(el => !row || el.closest?.(rows) === row);
    return heading?.textContent?.trim() || 'Faixa';
  }

  function song(row) {
    if (!row) return false;
    const ownLinks = [...row.querySelectorAll('a[href*="watch?"]')].filter(a => a.closest?.(rows) === row);
    const link = ownLinks.find(a => a.textContent?.trim()) || ownLinks[0];
    const id = idFromData(row.data) || idFromHref(link?.getAttribute?.('href') || link?.href);
    return Boolean(id) && { id, title: titleFromRow(row, link) };
  }

  function hasOwnTargets(row) {
    return [...row.querySelectorAll('.console-targets')].some(el => el.closest?.(rows) === row);
  }

  let lastClickedId = '';
  let lastClickedAt = 0;
  function dispatchClickLoad(payload) {
    if (!payload || !validId(payload.id)) return;
    lastClickedId = payload.id;
    lastClickedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    consoleLibrary.load(payload);
  }

  function decorate(row) {
    if (hasOwnTargets(row) || !song(row)) return;
    const box = document.createElement('span');
    box.className = 'console-targets';
    box.style.cssText = 'display:inline-flex;gap:5px;align-self:center;align-items:center;position:relative;z-index:2;margin:0 8px';
    for (const [index, cfg] of palette.entries()) {
      const btn = document.createElement('button');
      btn.textContent = cfg.label;
      btn.title = 'Carregar no Deck ' + cfg.label;
      btn.setAttribute('aria-label', 'Carregar no Deck ' + cfg.label);
      btn.style.cssText = [
        'cursor:pointer',
        'border-radius:5px',
        'border:1px solid ' + cfg.border,
        'background:' + cfg.bg,
        'color:' + cfg.accent,
        'padding:4px 9px',
        'font:700 11px/1.1 "Segoe UI",system-ui,sans-serif',
        'letter-spacing:0.06em',
        'transition:filter 120ms ease,transform 100ms ease',
      ].join(';');
      btn.onmouseenter = () => { btn.style.filter = 'brightness(1.22)'; };
      btn.onmouseleave = () => { btn.style.filter = ''; };
      btn.onclick = e => {
        e.stopPropagation();
        e.preventDefault();
        const s = song(row);
        if (s) dispatchClickLoad({ ...s, index });
      };
      box.append(btn);
    }
    const add=document.createElement('button');add.textContent='+';add.title='Escolher fila do Deck A ou B';
    add.setAttribute('aria-label',add.title);add.style.cssText=box.firstChild.style.cssText;
    add.onclick=e=>{e.preventDefault();e.stopPropagation();const track=song(row);if(track)consoleLibrary.load({...track,prepare:true});};
    box.append(add);
    const mount = row.tagName === 'YTMUSIC-CARD-SHELF-RENDERER'
      ? ([...row.querySelectorAll('.buttons-container')].find(el => el.closest?.(rows) === row) || row)
      : row;
    mount.append(box);
  }

  const pending = new Set();
  let timer;
  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      const row = change.target.closest?.(rows);
      if (row && !hasOwnTargets(row)) pending.add(row);
      for (const node of change.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches?.(rows)) pending.add(node);
        node.querySelectorAll?.(rows).forEach(item => pending.add(item));
      }
    }
    if (!timer && pending.size) {
      timer = setTimeout(() => {
        timer = null;
        for (const row of pending) if (row.isConnected) decorate(row);
        pending.clear();
      }, 120);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
  document.querySelectorAll(rows).forEach(decorate);

  // Intercept Play ("Reproduzir"), play overlays, thumbnails, and watch links anywhere in the catalog
  window.addEventListener('click', e => {
    const el = e.target;
    if (!el?.closest || el.closest('.console-targets')) return;

    const trigger = el.closest('yt-button-renderer,ytmusic-play-button-renderer,a[href*="watch?"]');
    if (trigger) {
      const id = idFromData(trigger.data) || idFromHref(trigger.getAttribute?.('href') || trigger.href);
      if (id) {
        const container = el.closest(rows);
        const s = (container && song(container)) || null;
        const title = (s && s.id === id ? s.title : '') || titleFromRow(container, trigger.tagName === 'A' ? trigger : null);
        e.preventDefault();
        e.stopImmediatePropagation();
        dispatchClickLoad({ id, title });
        return;
      }
    }

    const row = el.closest(rows);
    if (!row || !el.closest('img,[id*="thumbnail"],ytmusic-item-thumbnail-overlay-renderer')) return;
    const s = song(row);
    if (s) {
      e.preventDefault();
      e.stopImmediatePropagation();
      dispatchClickLoad(s);
    }
  }, true);

  // Hard safety net: if YouTube Music ever starts a <video> inside the 3rd view, pause it and forward to the DJ decks
  document.addEventListener?.('play', e => {
    const vid = e.target;
    if (!vid || (vid.tagName !== 'VIDEO' && !(typeof HTMLVideoElement !== 'undefined' && vid instanceof HTMLVideoElement))) return;
    vid.pause?.();
    e.stopImmediatePropagation?.();
    const data = document.querySelector('#movie_player')?.getVideoData?.() || {};
    const id = validId(data.video_id);
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (id && !(id === lastClickedId && now - lastClickedAt < 800)) {
      lastClickedId = id;
      lastClickedAt = now;
      consoleLibrary.load({ id, title: String(data.title || 'Faixa').trim() || 'Faixa' });
    }
  }, true);
})();
