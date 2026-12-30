// Runs in the extension's isolated world, on the top document only.
(async () => {
  const pair = await globalThis.chrome.runtime
    .sendMessage({ type: 'enabled' })
    .catch(() => null);
  if (!pair) return;
  const clean = (value) =>
    typeof value === 'string' && value.trim().length <= 180 ? value.trim() : '';
  function structured(item) {
    if (!item || typeof item !== 'object') return;
    if (item['@type'] === 'Movie') {
      const title = clean(item.name);
      const year = Number(clean(item.datePublished).match(/^\d{4}/)?.[0]);
      if (title && year) return { mediaType: 'movie', title, year };
    }
    if (item['@type'] === 'TVEpisode') {
      const title = clean(
        item.partOfSeries?.name ?? item.partOfSeason?.partOfSeries?.name
      );
      const season = Number(item.partOfSeason?.seasonNumber);
      const episode = Number(item.episodeNumber);
      if (title && season > 0 && episode > 0)
        return { mediaType: 'tv', title, season, episode };
    }
  }

  function identify() {
    // Limit both parsing and exported fields. Never follow metadata URLs.
    const candidates = new Map();
    function add(media) {
      if (media) candidates.set(JSON.stringify(media), media);
    }
    for (const script of [
      ...document.querySelectorAll('script[type="application/ld+json"]'),
    ].slice(0, 8)) {
      if (script.textContent.length > 65536) continue;
      try {
        const data = JSON.parse(script.textContent);
        const entries = Array.isArray(data)
          ? data
          : Array.isArray(data?.['@graph'])
            ? data['@graph']
            : [data];
        for (const item of entries) add(structured(item));
      } catch {
        // Malformed or unavailable public metadata.
      }
    }
    for (const raw of [
      navigator.mediaSession?.metadata?.title,
      document.title,
    ]) {
      const text = clean(raw).replace(
        /\s+[|–-]\s+(Netflix|Disney\+|Prime Video|Apple TV\+?)$/i,
        ''
      );
      const movie = text.match(/^(.+?)\s+\((\d{4})\)$/);
      const tv = text.match(
        /^(.+?)(?:\s*[:–-]\s*|\s+)S(\d{1,3})\s*E(\d{1,4})(?:\s.*)?$/i
      );
      if (movie)
        add({ mediaType: 'movie', title: movie[1], year: Number(movie[2]) });
      if (tv)
        add({
          mediaType: 'tv',
          title: tv[1],
          season: Number(tv[2]),
          episode: Number(tv[3]),
        });
    }
    return candidates.size === 1 ? candidates.values().next().value : undefined;
  }

  const sessions = new WeakMap();
  function observe(event) {
    const video = event.target;
    if (!event.isTrusted || !(video instanceof HTMLVideoElement)) return;
    if (event.type === 'emptied') {
      sessions.delete(video);
      return;
    }
    const path = location.origin + location.pathname;
    const durationSeconds = Math.round(video.duration);
    const positionSeconds = Math.round(video.currentTime);
    if (
      !Number.isFinite(durationSeconds) ||
      durationSeconds < 300 ||
      durationSeconds > 604800 ||
      !Number.isFinite(positionSeconds) ||
      positionSeconds > durationSeconds ||
      video.seeking
    )
      return;
    const now = performance.now();
    let state = sessions.get(video);
    if (
      !state ||
      path !== state.path ||
      Math.abs(durationSeconds - state.durationSeconds) > 2 ||
      state.done
    ) {
      if (
        event.type !== 'playing' ||
        document.visibilityState !== 'visible' ||
        video.getBoundingClientRect().width < 240
      )
        return;
      state = {
        path,
        durationSeconds,
        id: crypto.randomUUID(),
        lastAt: now,
        lastTime: video.currentTime,
        watched: 0,
        sentAt: -Infinity,
      };
      sessions.set(video, state);
    }
    const elapsed = (now - state.lastAt) / 1000;
    const delta = video.currentTime - state.lastTime;
    state.lastTime = video.currentTime;
    state.lastAt = now;
    if (event.type === 'playing') {
      state.paused = false;
      return;
    }
    if (delta > 0 && delta <= elapsed * Math.max(1, video.playbackRate) + 1)
      state.watched += delta;
    const complete = video.ended && positionSeconds >= durationSeconds * 0.95;
    const paused = event.type === 'pause';
    if (
      state.watched < 10 ||
      positionSeconds < 1 ||
      (paused && state.paused && !complete) ||
      (!complete && !paused && (video.paused || now - state.sentAt < 30000))
    )
      return;
    state.sentAt = now;
    state.done = complete;
    state.paused = paused;
    const media = identify();
    const signature = JSON.stringify(media);
    if (state.signature && signature !== state.signature) {
      // Changing metadata mid-play can indicate a new SPA episode. Wait for fresh playback.
      sessions.delete(video);
      return;
    }
    state.signature = signature;
    const report = {
      path,
      pair,
      media,
      sessionId: state.id,
      observedAt: new Date().toISOString(),
      event: complete ? 'complete' : paused ? 'pause' : 'progress',
      positionSeconds,
      durationSeconds,
    };
    try {
      globalThis.chrome.runtime.sendMessage(report).catch(() => {});
    } catch {
      // Extension reloaded while this tab was open.
    }
  }
  for (const name of ['playing', 'timeupdate', 'pause', 'ended', 'emptied']) {
    document.addEventListener(name, observe, true);
  }
})();
