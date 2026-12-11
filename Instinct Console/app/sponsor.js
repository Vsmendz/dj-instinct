// Per-player SponsorBlock segment skipper reading live settings from the Plugins menu.
(() => {
  if (window.__instinctSponsorInstalled) return;
  window.__instinctSponsorInstalled = true;
  const fetchSegments = id =>
    typeof window.getSponsorSegments === 'function'
      ? window.getSponsorSegments(id)
      : window.ipcRenderer?.invoke('instinct:sponsor-segments', id);
  if (typeof fetchSegments !== 'function') return;
  let current, segments = [];
  document.addEventListener('timeupdate', event => {
    const player = document.querySelector('#movie_player');
    const video = event.target;
    if (!player || !(video instanceof HTMLVideoElement) || !player.contains(video) || player.classList.contains('ad-showing')) return;
    const id = player.getVideoData?.().video_id;
    if (!id) return;
    if (id !== current) {
      current = id;
      segments = [];
      Promise.resolve(fetchSegments(id)).then(result => {
        if (current === id && Array.isArray(result)) segments = result;
      }).catch(() => {});
      return;
    }
    const skip = segments.find(([from, to]) => from <= video.currentTime && video.currentTime < to);
    if (skip) video.currentTime = skip[1];
  }, true);
})();
