export const hosts = {
  netflix: 'www.netflix.com',
  disney: 'www.disneyplus.com',
  prime: 'www.primevideo.com',
  apple: 'tv.apple.com',
};

export const validKey = (key) =>
  typeof key === 'string' && /^sngc_[a-zA-Z0-9_-]{43}$/.test(key);

function page(url, enabled) {
  const { origin, pathname, username, password } = new URL(url);
  const provider = enabled.find((p) => origin === 'https://' + hosts[p]);
  if (!provider || username || password) return;
  return { origin, provider, path: origin + pathname };
}

const positive = (n) => Number.isSafeInteger(n) && n > 0 && n <= 1_000_000_000;
function cleanTitle(text) {
  if (typeof text !== 'string' || /\p{Cc}|https?:|:\/\/|@/iu.test(text)) return;
  const title = text.trim();
  if (title && title.length <= 180) return title;
}

export function identity(input) {
  if (!input || !['movie', 'tv'].includes(input.mediaType)) return;
  const media = { mediaType: input.mediaType };
  for (const key of ['tmdbId', 'tvdbId', 'year', 'season', 'episode']) {
    if (input[key] === undefined) continue;
    if (!positive(input[key])) return;
    media[key] = input[key];
  }
  if (media.mediaType === 'tv') {
    if (
      !media.season ||
      !media.episode ||
      media.season > 10000 ||
      media.episode > 10000
    )
      return;
  } else if (media.season || media.episode) return;
  if (media.year && (media.year < 1800 || media.year > 2200)) return;
  const title = cleanTitle(input.title);
  if (title) media.title = title;
  if (
    media.tmdbId ||
    media.tvdbId ||
    (title && (media.mediaType === 'tv' || media.year))
  )
    return media;
}

export function validateMapping(url, value, enabled) {
  const target = page(url, enabled);
  const media = identity(value);
  if (
    !target ||
    url === target.origin + '/' ||
    target.path !== url ||
    !media ||
    !(media.tmdbId || media.tvdbId)
  ) {
    throw new Error(
      'Use an exact HTTPS title path and a valid TMDB or TVDB mapping.'
    );
  }
  return media;
}

const playerPaths = {
  netflix: /^\/watch\/\d+\/?$/,
  disney: /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:play|video)\//i,
  prime: /^\/(?:region\/\w+\/)?(?:detail|gp\/video\/detail)\//,
  apple: /^\/(?:[a-z]{2}\/)?(?:movie|episode)\//,
};

export function senderPage(sender, config, extensionId) {
  if (
    sender.id !== extensionId ||
    sender.frameId !== 0 ||
    !Number.isInteger(sender.tab?.id) ||
    sender.tab.id < 0 ||
    sender.tab.incognito ||
    !sender.url ||
    (sender.documentLifecycle && sender.documentLifecycle !== 'active')
  )
    return;
  let source;
  try {
    source = page(sender.url, config.enabled);
  } catch {
    return;
  }
  if (source && sender.origin === source.origin) return source;
}

export function playback(
  message,
  sender,
  config,
  extensionId,
  now = Date.now()
) {
  const source = senderPage(sender, config, extensionId);
  if (!message || !source || source.path !== message.path) return;
  const mapped = config.mappings[source.path];
  if (
    !mapped &&
    !playerPaths[source.provider].test(new URL(source.path).pathname)
  )
    return;
  const media = identity(mapped ?? message.media);
  const { event, sessionId, observedAt, durationSeconds, positionSeconds } =
    message;
  if (
    !media ||
    !['progress', 'pause', 'complete'].includes(event) ||
    typeof sessionId !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(sessionId) ||
    typeof observedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(observedAt) ||
    !Number.isFinite(Date.parse(observedAt)) ||
    Math.abs(Date.parse(observedAt) - now) > 60000 ||
    !positive(durationSeconds) ||
    durationSeconds < 300 ||
    durationSeconds > 604800 ||
    !positive(positionSeconds) ||
    positionSeconds > durationSeconds ||
    (event === 'complete' && positionSeconds < durationSeconds * 0.95)
  )
    return;
  return {
    provider: source.provider,
    sessionId,
    event,
    observedAt,
    media,
    positionSeconds,
    durationSeconds,
  };
}

// Never attach the credential to a redirect or replay under a different token.
export async function deliver(
  origin,
  payload,
  readKey,
  request = fetch,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
) {
  const key = await readKey();
  if (!validKey(key)) return 'off';
  const body = JSON.stringify(payload);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt && key !== (await readKey())) return 'off';
    let delay = 750 * 2 ** attempt;
    try {
      const response = await request(origin + '/api/v1/tracking/events', {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(4500),
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': key },
        body,
      });
      const { status } = response;
      if (status === 200 || status === 201) return 'sent';
      if (status !== 429 && status < 500) return String(status);
      const retry = response.headers.get('Retry-After');
      if (retry) {
        const requested = /^\d+$/.test(retry)
          ? Number(retry) * 1000
          : Date.parse(retry) - Date.now();
        if (requested > 4000) return String(status);
        if (requested > delay) delay = requested;
      }
    } catch {
      // Only a generic delivery state leaves the worker. Never log requests.
    }
    if (attempt < 2) await wait(delay);
  }
  return 'unavailable';
}
