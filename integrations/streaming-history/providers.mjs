import { createHash } from 'node:crypto';
import { readDated } from './dated.mjs';

export const urls = Object.freeze({
  netflix: 'https://www.netflix.com/viewingactivity',
  prime: 'https://www.primevideo.com/settings/watch-history',
  disney: 'https://www.disneyplus.com/home',
  apple: 'https://tv.apple.com/pt',
});

// These selectors are deliberately restricted to Continue Watching. Never infer
// activity from a recommendation, a queue, a missing card or a next episode.
const shelves = {
  disney: {
    shelf:
      '[data-testid="continue-watching"], [data-testid="continue-watching-collection"], [data-gv2elementkey="continue-watching"]',
    row: '[data-testid="set-item"], [role="listitem"], li',
    title: '[data-testid="title"], h3, h4',
  },
  apple: {
    shelf:
      '[data-testid="continue-watching"], [data-testid="up-next"], [data-test-id="continue-watching"]',
    row: '[data-testid="lockup"], [role="listitem"], li',
    title: '[data-testid="title"], [data-testid="lockup-title"], h3, h4',
  },
};
export const session = (...fields) =>
  createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const clean = (s) =>
  typeof s === 'string' &&
  s.trim().length <= 200 &&
  !/[:][/][/]|@|[\r\n]/.test(s)
    ? s.trim()
    : '';

export function identify(row, mappings) {
  const title = clean(row.title);
  if (!title || /\b(trailer|teaser|preview|tráiler|antevisão)\b/i.test(title))
    return;
  const key =
    row.season && row.episode
      ? title + ' S' + row.season + 'E' + row.episode
      : row.episodeTitle
        ? title + ' S' + row.season + ' ' + row.episodeTitle
        : title;
  if (mappings && Object.hasOwn(mappings, key)) {
    const m = mappings[key];
    if (!m || !(m.tmdbId || m.tvdbId)) return;
    // The local mapping, never a provider URL, is the user's explicit choice.
    return m;
  }
  if (row.season && (row.episode || clean(row.episodeTitle))) {
    return {
      mediaType: 'tv',
      title,
      season: row.season,
      episode: row.episode,
      episodeTitle: clean(row.episodeTitle) || undefined,
    };
  }
  if (row.mediaType === 'tv' || row.season || row.episode || row.episodeTitle)
    return;
  if (
    !row.mediaType &&
    /\b(?:season|temporada|epis[oó]dio|episode|[st]\d+\s*e\d+)\b/i.test(title)
  )
    return;
  // Only a unique title match, with no competing series, is accepted for
  // a standalone, untyped film label on an account history page.
  if (!row.mediaType && !row.observedOn) return;
  return { mediaType: 'movie', title, year: row.year };
}

function seconds(value) {
  if (!/^(?:\d{1,2}:)?[0-5]?\d:[0-5]\d$/.test(value)) return;
  return value.split(':').reduce((n, v) => n * 60 + Number(v), 0);
}
function measure(row) {
  const pos = seconds(row.position);
  const dur = seconds(row.duration);
  if (pos && dur && pos < dur && dur <= 604800)
    return { positionSeconds: pos, durationSeconds: dur };
  if (row.position || row.duration) return;
  if (row.percent > 0 && row.percent < 100)
    return { progressPercent: row.percent };
}

async function readShelf(page, provider, overrides) {
  const selectors = {
    ...shelves[provider],
    episode:
      '[data-testid="episode"], [data-testid="subtitle"], [data-testid="episode-number"]',
    position: '[data-testid="position"]',
    duration: '[data-testid="duration"]',
    progress: 'progress, [role="progressbar"]',
    ...overrides,
  };
  if (
    Object.values(selectors).some(
      (s) =>
        typeof s !== 'string' || !s.trim() || s.length > 500 || s.includes('>>')
    )
  )
    throw new Error('Review shelf selectors.');
  let shelf = page.locator('css=' + selectors.shelf).filter({ visible: true });
  if (!overrides?.shelf) {
    const heading = page.getByRole('heading', {
      name: /^(continue watching|continuar a ver|continuar a assistir)$/i,
    });
    const named = page
      .locator('section, [role="region"]')
      .filter({ has: heading, visible: true });
    await shelf
      .or(named)
      .first()
      .waitFor({ state: 'visible', timeout: 4000 })
      .catch(() => {});
    if (!(await shelf.count())) shelf = named;
  }
  const cards = shelf.locator('css=' + selectors.row).filter({ visible: true });
  if (!overrides?.shelf && !(await shelf.count())) return [];
  await cards
    .first()
    .waitFor({ state: 'visible', timeout: 4000 })
    .catch(() => {});
  if ((await shelf.count()) !== 1) return [];
  return cards.evaluateAll((elements, s) => {
    function one(element, selector) {
      const nodes = Array.from(element.querySelectorAll(selector)).filter((n) =>
        n.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      );
      if (nodes.length === 1) return nodes[0];
    }
    function text(el, sel) {
      return one(el, sel)?.innerText?.trim() ?? '';
    }
    return elements.slice(0, 200).map((el) => {
      const bar = one(el, s.progress);
      const native = bar?.tagName === 'PROGRESS';
      const value = Number(
        bar?.getAttribute(native ? 'value' : 'aria-valuenow')
      );
      const max = native
        ? bar.max
        : Number(bar?.getAttribute('aria-valuemax') ?? 100);
      const min = Number(bar?.getAttribute('aria-valuemin') ?? 0);
      const percent =
        value > 0 && value < max && min === 0
          ? Math.floor((value * 100) / max)
          : 0;
      const title = text(el, s.title);
      const episode = text(el, s.episode);
      const link = el.querySelector('a[href]')?.getAttribute('href') ?? '';
      // Do not export the href, even to the local runner.
      const film = /\/(movie|movies)\//i.test(link);
      return {
        title,
        episode,
        film,
        position: text(el, s.position),
        duration: text(el, s.duration),
        percent,
      };
    });
  }, selectors);
}

function decodeShelf(row) {
  const match = row.episode.match(
    /^(?:S|T|Temporada\s+|Season\s+)(\d{1,4})\s*[,·:-]?\s*(?:E|Episode\s+|Episódio\s+)(\d{1,4})(?:\s*[:·–-]\s*(.+))?$/i
  );
  if (match && !row.film)
    return {
      title: row.title,
      mediaType: 'tv',
      season: Number(match[1]),
      episode: Number(match[2]),
      episodeTitle: match[3],
    };
  if (row.episode) return;
  return { title: row.title, mediaType: row.film ? 'movie' : undefined };
}

export async function readActivity(page, provider, config = {}) {
  if (
    !Object.hasOwn(urls, provider) ||
    new URL(page.url()).origin !== new URL(urls[provider]).origin
  )
    throw new Error('Unexpected provider origin.');
  const dated = provider === 'netflix' || provider === 'prime';
  const rows = dated
    ? await readDated(page, provider, config)
    : await readShelf(page, provider, config.selectors);
  const found = new Map();
  const observedAt = new Date().toISOString();
  for (const row of rows) {
    const info = dated ? row : decodeShelf(row);
    const media = info && identify(info, config.mappings);
    if (!media) continue;
    const sessionId = session(provider, media, row.observedOn);
    const base = { provider, sessionId, media };
    if (dated)
      found.set(sessionId, {
        ...base,
        event: 'activity',
        observedOn: row.observedOn,
      });
    else {
      const progress = measure(row);
      if (!progress) continue;
      const event = { ...base, event: 'resume', observedAt, ...progress };
      if (!found.has(sessionId)) found.set(sessionId, event);
      else if (JSON.stringify(found.get(sessionId)) !== JSON.stringify(event))
        found.set(sessionId, null);
    }
  }
  return [...found.values()].filter(Boolean);
}
