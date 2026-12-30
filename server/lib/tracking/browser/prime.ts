// Adapted from gac3k/tv-tracker (4e707826), apps/server/src/providers/prime.
// Regional routing and history response shapes also derive from Universal
// Trakt Scrobbler, MIT, copyright (c) 2020 trakt-tools. See NOTICE.
import {
  SourceError,
  type ApiClient,
  type Identity,
  type Observation,
} from './source';

// Portugal uses the European site. Do not select an arbitrary API host from
// response data or assume a device identity to obtain a startup configuration.
const catalogue =
  'https://atv-ps-eu.primevideo.com/cdp/catalog/GetPlaybackResources';
const website = 'https://www.primevideo.com';
const account = website + '/region/eu/api/';
const pages = 5;
const limit = 150;
const groupSize = 20;

type Item = Record<string, unknown>;
type Media = Observation['media'];
type Entry = { id: string; time: number; item: Item; parents: Item[] };

function object(value: unknown): Item | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Item)
    : undefined;
}

function check(
  ok: unknown,
  code: 'profile' | 'signin' | 'unavailable' = 'unavailable'
): asserts ok {
  if (!ok) throw SourceError.forCode(code);
}

async function json(api: ApiClient, url: string) {
  try {
    const data = object(await api.get(url, { Accept: 'application/json' }));
    check(data);
    return data;
  } catch (error) {
    if (error instanceof SourceError) throw error;
    throw SourceError.forCode('unavailable');
  }
}

function label(value: unknown, max = 200): string | undefined {
  if (typeof value !== 'string' || value.length > max || /\p{Cc}/u.test(value))
    return;
  return value.trim().normalize() || undefined;
}

async function selected(api: ApiClient): Promise<Identity> {
  const { profiles } = await json(api, account + 'getProfiles');
  check(Array.isArray(profiles) && profiles.length <= 20);
  check(profiles.length, 'signin');
  const active = profiles.map(object).filter((row) => row?.isSelected === true);
  check(active.length === 1, 'profile');
  const id = label(active[0]?.id, 256);
  const name = label(active[0]?.name);
  check(id && name, 'profile');
  return { id, name };
}

export async function primeProfile(api: ApiClient): Promise<Identity> {
  return selected(api);
}

async function verify(api: ApiClient, expected: Identity) {
  const current = await selected(api);
  check(
    current.id === expected.id && current.name === expected.name,
    'profile'
  );
}

function history(response: Item) {
  check(Array.isArray(response.widgets));
  const matches = response.widgets
    .map(object)
    .filter((w) => w?.widgetType === 'watch-history');
  check(matches.length === 1);
  const content = object(object(matches[0]?.content)?.content);
  check(content);
  if (!Array.isArray(content.titles)) {
    check(
      typeof content.message === 'string' &&
        content.titles === undefined &&
        !content.nextToken
    );
    return { days: [], next: undefined };
  }
  const next = content.nextToken;
  check(
    next == null ||
      (typeof next === 'string' && next.length <= 1024 && !/\p{Cc}/u.test(next))
  );
  return { days: content.titles, next: next || undefined };
}

function collect(
  days: unknown[],
  entries: Map<string, Entry>,
  undated: Set<string>
) {
  let remaining = 2000;
  function visit(raw: unknown, parents: Item[]) {
    check(--remaining >= 0 && parents.length <= 2);
    const item = object(raw);
    if (!item) return;
    const children = item.children;
    if (children != null && !Array.isArray(children)) return;
    if (children?.length) {
      for (const child of children) visit(child, [...parents, item]);
      return;
    }
    const { gti: id, time } = item;
    // Prime dates are epoch milliseconds. Do not silently interpret a
    // missing or second-resolution value as an old completed play.
    if (
      typeof id !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,159}$/.test(id)
    )
      return;
    if (
      typeof time !== 'number' ||
      !Number.isSafeInteger(time) ||
      time < Date.UTC(2000, 0, 1) ||
      time > Date.now() + 60000
    ) {
      // We cannot establish which play owns the current progress.
      undated.add(id);
      return;
    }
    entries.set(JSON.stringify([id, time]), { id, time, item, parents });
  }
  check(days.length <= 500);
  for (const day of days) {
    const titles = object(day)?.titles;
    check(Array.isArray(titles));
    for (const title of titles) visit(title, []);
  }
}

function title(value: unknown) {
  const raw = label(object(value)?.text ?? value, 240);
  if (
    !raw ||
    /@|:\/\/|[<>]|^\/|^www\.|\b(?:trailers?|prévia|antevisão|teasers?|extras?|bonus content|preview)\b/iu.test(
      raw
    )
  )
    return;
  return (
    raw
      .replace(/&amp;/g, '&')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/ \[\w+\/\w+\]$/u, '')
      .trim() || undefined
  );
}

function coordinate(value: unknown) {
  const n =
    typeof value === 'string' && /^\d{1,4}$/.test(value)
      ? Number(value)
      : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 10000
    ? n
    : undefined;
}

function movie(raw: unknown, year: unknown): Media | undefined {
  let text = title(raw);
  if (
    !text ||
    /\b(?:season|temporada|episódio|episode|[ST]\s*\d+(?:\s*E\s*\d+)?)\b/iu.test(
      text
    )
  )
    return;
  const date = text.match(/^(.+) \(((?:18|19|20|21)\d\d)\)$/);
  if (date) text = date[1];
  if (text.length > 200) return;
  const release = coordinate(year) ?? (date ? Number(date[2]) : undefined);
  return {
    mediaType: 'movie',
    title: text,
    ...(release && release >= 1800 && release <= 2200 && { year: release }),
  };
}

function identify(entry: Entry, enriched: Item | undefined): Media | undefined {
  const { item, parents } = entry;
  const metadata =
    object(item.catalogMetadata) ?? object(enriched?.catalogMetadata);
  const catalog = object(metadata?.catalog) ?? object(item.catalog);
  const kind = catalog?.entityType ?? item.entityType;
  const isEpisode = kind === 'TV Show' || kind === 'Episode';
  if (kind !== undefined && kind !== 'Movie' && !isEpisode) return;
  if (!parents.length && !isEpisode)
    return movie(
      catalog?.title ?? item.title,
      catalog?.releaseYear ?? item.year
    );
  if (kind === 'Movie') return;

  // Some pages provide complete catalog fields. Other pages identify an
  // episode only through the series heading and localized child label.
  const ancestors = object(metadata?.family)?.tvAncestors;
  const family = Array.isArray(ancestors)
    ? ancestors.map((a) => object(object(a)?.catalog))
    : [];
  const heading = title(family[1]?.title ?? parents[0]?.title);
  const detail = title(catalog?.title ?? item.title);
  if (!heading || (!detail && item.title !== undefined)) return;
  const seasonLabel = title(parents.at(-1)?.title) ?? heading;
  const suffix = /\b(?:season|temporada|[ST])\s*(\d{1,4})$/iu;
  const series = heading
    .replace(/(?:\s*[-:–—·]\s*|\s+)(?:season|temporada|[ST])\s*\d{1,4}$/iu, '')
    .trim();
  const episodeLabel = detail?.match(
    /^(?:(?:season|temporada|[ST])\s*(\d{1,4})\s*[-:.–—·,]?\s*)?(?:episode|episódio|ep\.?|e)\s*(\d{1,4})(?=$|\s|[-:.–—·])/iu
  );
  const season = coordinate(
    family[0]?.seasonNumber ??
      item.seasonNumber ??
      seasonLabel.match(suffix)?.[1] ??
      episodeLabel?.[1]
  );
  const episode = coordinate(
    catalog?.episodeNumber ??
      item.episodeNumber ??
      episodeLabel?.[2] ??
      detail?.match(/\((?:episode|episódio)\s+(\d{1,4})\)$/iu)?.[1]
  );
  if (
    !season ||
    !episode ||
    !series ||
    series.length > 200 ||
    (episodeLabel?.[1] && season !== Number(episodeLabel[1])) ||
    (episodeLabel?.[2] && episode !== Number(episodeLabel[2]))
  )
    return;
  return { mediaType: 'tv', title: series, season, episode };
}

function observations(
  entries: Entry[],
  metadata: Map<string, Item>,
  undated: Set<string>
) {
  const output: Observation[] = [];
  const latestIds = new Set(undated);
  const latestTitles = new Set<string>();
  const emitted = new Set<string>();
  // Enrichments describe a title's current progress, not progress at each
  // historical timestamp. A later unmatchable play still supersedes an old one.
  for (const entry of entries) {
    const enriched = metadata.get(entry.id);
    const newest = !latestIds.has(entry.id);
    latestIds.add(entry.id);
    const media = identify(entry, enriched);
    if (!media) continue;
    const key = JSON.stringify(media);
    const stamp = key + '@' + entry.time;
    if (emitted.has(stamp)) continue;
    emitted.add(stamp);
    const result: Observation = {
      media,
      observedAt: new Date(entry.time).toISOString(),
    };
    const percent = object(enriched?.progress)?.percentage;
    if (
      newest &&
      !latestTitles.has(key) &&
      typeof percent === 'number' &&
      Number.isFinite(percent)
    ) {
      if (percent === 100) result.completed = true;
      else if (percent >= 1 && percent < 100)
        result.progressPercent = Math.floor(percent);
    }
    latestTitles.add(key);
    output.push(result);
  }
  return output;
}

export async function primeActivity(
  api: ApiClient,
  expected: Identity
): Promise<Observation[]> {
  await verify(api, expected);
  const found = new Map<string, Entry>();
  const undated = new Set<string>();
  const visited = new Set<string>();
  let next: string | undefined;
  for (let page = 0; page < pages; page++) {
    const query = new URLSearchParams({
      widgetArgs: JSON.stringify(next ? { nextToken: next } : {}),
    });
    const result = history(
      await json(api, account + 'getWatchHistorySettingsPage?' + query)
    );
    collect(result.days, found, undated);
    await verify(api, expected);
    next = result.next;
    if (!next) break;
    check(!visited.has(next));
    visited.add(next);
    if (found.size >= limit) break;
  }
  const entries = [...found.values()]
    .sort((a, b) => b.time - a.time)
    .slice(0, limit);
  const ids = [...new Set(entries.map((e) => e.id))];
  const metadata = new Map<string, Item>();
  for (let i = 0; i < ids.length; i += groupSize) {
    const group = ids.slice(i, i + groupSize);
    const query = new URLSearchParams({
      metadataToEnrich: JSON.stringify({ playback: true }),
      titleIDsToEnrich: JSON.stringify(group),
    });
    const response = await json(api, account + 'enrichItemMetadata?' + query);
    const enrichments = object(response.enrichments);
    check(enrichments);
    for (const id of group) {
      const item = Object.hasOwn(enrichments, id) && object(enrichments[id]);
      if (item) metadata.set(id, item);
    }
    await verify(api, expected);
  }
  // Some history entries contain only an opaque GTI and a timestamp.
  // Request the public-facing catalogue fields only, never a stream, player
  // token, licence or playback manifest. Check the viewer again before use.
  const lookedUp = new Set<string>();
  for (const entry of entries) {
    const { id, item } = entry;
    const existing = metadata.get(id);
    if (
      lookedUp.has(id) ||
      item.catalogMetadata ||
      existing?.catalogMetadata ||
      item.entityType ||
      item.catalog ||
      item.title !== undefined
    )
      continue;
    lookedUp.add(id);
    const query = new URLSearchParams({
      asin: id,
      desiredResources: 'CatalogMetadata',
      resourceUsage: 'CacheResources',
      videoMaterialType: 'Feature',
      titleDecorationScheme: 'primary-content',
      uxLocale: 'pt_PT',
    });
    const data = await json(api, catalogue + '?' + query);
    const catalogMetadata = object(data.catalogMetadata);
    const catalog = object(catalogMetadata?.catalog);
    check(catalog && (catalog.id === undefined || catalog.id === id));
    metadata.set(id, { ...existing, catalogMetadata });
  }
  if (lookedUp.size) await verify(api, expected);
  return observations(entries, metadata, undated);
}
