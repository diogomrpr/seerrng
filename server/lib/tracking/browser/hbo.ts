// Based on the HBO Max data model in omarshahine/trakt-plugin at 09bd8634,
// sources/hbomax.go (MIT). Only catalogue evidence is imported.
import {
  SourceError,
  type ApiClient,
  type Identity,
  type Observation,
} from './source';

// HBO Max's web catalogue can expose an explicit episode completion flag.
// It does not give a dated viewing history. Never use a search, a shelf, a
// release date or the time of this sync as evidence of a play.
const origin = 'https://default.prd.api.hbomax.com';
const decorate = { include: 'default', decorators: 'viewingHistory' };
const maxPages = 50;
const unavailable = () => SourceError.forCode('unavailable');

type Entity = Record<string, unknown>;
type Show = { id: string; title: string; route: string };

function object(value: unknown): Entity {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Entity)
    : {};
}

const list = (value: unknown) =>
  Array.isArray(value) ? value.map(object) : [];
const attributes = (item: Entity) => object(item.attributes);
const relation = (item: Entity, key: string) =>
  object(object(item.relationships)[key]).data;
const normalize = (text: string) =>
  text.normalize().trim().replace(/\s+/gu, ' ').toLowerCase();
const validLabel = (text: unknown): text is string =>
  typeof text === 'string' &&
  !!text.trim() &&
  text.length <= 200 &&
  !/\p{Cc}|@|:\/\//u.test(text);
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,199}$/.test(id);
const coordinate = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 10000;

// The client owns the session and blocks redirects. No provider-supplied URL,
// cookies, client impersonation or device identifiers belong in the adapter.
async function get(
  api: ApiClient,
  path: string,
  params?: Record<string, string>
) {
  const url = origin + path + (params ? '?' + new URLSearchParams(params) : '');
  try {
    const doc = object(
      await api.get(url, {
        Accept: 'application/json',
        'x-disco-params': 'realm=bolt',
      })
    );
    if (doc.errors && (!Array.isArray(doc.errors) || doc.errors.length))
      throw unavailable();
    return doc;
  } catch (error) {
    if (error instanceof SourceError) throw error;
    throw unavailable();
  }
}

export async function hboProfile(api: ApiClient): Promise<Identity> {
  const me = attributes(object((await get(api, '/users/me')).data));
  if (me.anonymous !== false) throw SourceError.forCode('signin');
  const id = me.selectedProfileId;
  if (!validId(id)) throw SourceError.forCode('profile');
  const { data } = await get(api, '/users/me/profiles');
  const selected = list(data).filter((entry) => entry.id === id);
  const name = selected.length === 1 && attributes(selected[0]).profileName;
  if (!validLabel(name)) throw SourceError.forCode('profile');
  return { id, name: name.trim().normalize() };
}

function showOf(item?: Entity): Show | undefined {
  if (!item || item.type !== 'show' || !validId(item.id)) return;
  const { name, alternateId, showType } = attributes(item);
  if (showType === 'MOVIE') return;
  const route = alternateId === '' ? item.id : (alternateId ?? item.id);
  if (!validLabel(name) || !validId(route)) return;
  return { id: item.id, title: name.trim().normalize(), route };
}

// Follow only collection -> item -> video -> show links. The included array
// can also contain recommendations, unrelated search results and My List.
function continueWatching(items: Entity[]) {
  const index = new Map<string, Entity>();
  for (const item of items) {
    if (typeof item.type !== 'string' || !validId(item.id)) continue;
    const key = item.type + '/' + item.id;
    if (index.has(key)) throw unavailable();
    index.set(key, item);
  }
  const lookup = (ref: Entity) =>
    typeof ref.type === 'string' && validId(ref.id)
      ? index.get(ref.type + '/' + ref.id)
      : undefined;
  const shows: Show[] = [];
  for (const item of items) {
    const name = attributes(item).name;
    if (
      item.type !== 'collection' ||
      typeof name !== 'string' ||
      !/(?:^|-)continue-watching(?:-|$)/.test(name)
    )
      continue;
    for (const ref of list(relation(item, 'items'))) {
      const row = lookup(ref);
      const video = row && lookup(object(relation(row, 'video')));
      if (video?.type !== 'video' || attributes(video).videoType !== 'EPISODE')
        continue;
      const show = showOf(lookup(object(relation(video, 'show'))));
      if (show) shows.push(show);
    }
  }
  return shows;
}

type Catalogue = (
  path: string,
  params?: Record<string, string>
) => Promise<{ items: Entity[]; meta: Entity }>;

async function completed(api: Catalogue, show: Show): Promise<Observation[]> {
  const found = new Map<string, Observation | null>();
  function collect(items: Entity[], selectedSeason?: number) {
    const mixed = items.some(
      (item) => item.type === 'show' && item.id !== show.id
    );
    for (const item of items) {
      if (item.type !== 'video') continue;
      const a = attributes(item);
      const { seasonNumber: season, episodeNumber: episode } = a;
      const done = object(a.viewingHistory).completed;
      if (
        a.videoType !== 'EPISODE' ||
        !coordinate(season) ||
        !coordinate(episode) ||
        typeof done !== 'boolean' ||
        (selectedSeason && selectedSeason !== season)
      )
        continue;

      // A show page may include unrelated episodes. Only a scoped season
      // request can establish ownership when the explicit link is absent.
      const owner = relation(item, 'show');
      if (owner === undefined) {
        if (!selectedSeason || mixed) continue;
      } else if (object(owner).type !== 'show' || object(owner).id !== show.id)
        continue;
      const key = season + '/' + episode;
      if (!done) found.set(key, null);
      else if (!found.has(key))
        found.set(key, {
          media: { mediaType: 'tv', title: show.title, season, episode },
          completed: true,
        });
    }
  }

  const page = await api('/cms/routes/show/' + encodeURIComponent(show.route));
  const identities = page.items.filter(
    (item) => item.type === 'show' && item.id === show.id
  );
  if (
    identities.some((item) => {
      const name = attributes(item).name;
      return (
        name !== undefined &&
        (!validLabel(name) || normalize(name) !== normalize(show.title))
      );
    })
  )
    throw unavailable();
  collect(page.items);
  const requested = new Set<string>();
  for (const rail of page.items) {
    const { name, component } = attributes(rail);
    if (
      rail.type !== 'collection' ||
      typeof name !== 'string' ||
      !/(?:^|-)episodes(?:-|$)/.test(name) ||
      !validId(rail.id)
    )
      continue;
    const options = list(object(component).filters).flatMap((filter) =>
      list(filter.options)
    );
    for (const { value } of options) {
      const season =
        typeof value === 'string' && /^\d{1,4}$/.test(value)
          ? Number(value)
          : value;
      if (!coordinate(season)) continue;
      const key = rail.id + '/' + season;
      if (requested.has(key)) continue;
      requested.add(key);
      const path = '/cms/collections/' + encodeURIComponent(rail.id);
      let pages: number | undefined;
      for (let pageNumber = 1; pageNumber <= (pages ?? 1); pageNumber++) {
        const { items, meta } = await api(path, {
          ...decorate,
          'pf[show.id]': show.id,
          'pf[seasonNumber]': String(season),
          ...(pageNumber > 1 && { 'page[items.number]': String(pageNumber) }),
        });
        if (
          meta.itemsCurrentPage !== undefined &&
          meta.itemsCurrentPage !== pageNumber
        )
          throw unavailable();
        const total = meta.itemsTotalPages;
        if (total !== undefined) {
          if (
            !coordinate(total) ||
            total > maxPages ||
            (pages && total !== pages)
          )
            throw unavailable();
          pages = total;
        }
        collect(items, season);
      }
    }
  }
  return [...found.values()].filter((row): row is Observation => row !== null);
}

export async function hboActivity(
  api: ApiClient,
  expected: Identity,
  candidates: string[]
): Promise<Observation[]> {
  const verify = async () => {
    const current = await hboProfile(api);
    if (current.id !== expected.id || current.name !== expected.name)
      throw SourceError.forCode('profile');
  };
  await verify();
  // Reserve four reads for the profile checks. Never return partial history
  // on a bad page, a provider failure or an exhausted request budget.
  let remaining = 196;
  const catalogue: Catalogue = async (path, params = decorate) => {
    if (--remaining < 0) throw unavailable();
    const { included, data } = await get(api, path, params);
    if (!Array.isArray(included) || included.length > 10000)
      throw unavailable();
    return { items: list(included), meta: object(object(data).meta) };
  };
  const shelf = await catalogue('/cms/routes/my-stuff');
  const selected = new Map<string, Show | null>();
  for (const show of continueWatching(shelf.items)) {
    const name = normalize(show.title);
    if (!selected.has(name)) selected.set(name, show);
    else if (selected.get(name)?.id !== show.id) selected.set(name, null);
  }
  // Names in this argument were explicitly approved by the viewer. Never
  // search for names discovered in other account lists, related media or ads.
  for (const candidate of candidates) {
    if (!validLabel(candidate)) continue;
    const name = normalize(candidate);
    if (selected.has(name)) continue;
    const { items, meta } = await catalogue('/cms/routes/search/result', {
      include: 'default',
      'contentFilter[query]': candidate.trim(),
    });
    const exact = items
      .map(showOf)
      .filter((show): show is Show => !!show && normalize(show.title) === name);
    selected.set(
      name,
      exact.length === 1 && (meta.itemsTotalPages ?? 1) === 1 ? exact[0] : null
    );
  }
  const results: Observation[] = [];
  for (const show of selected.values()) {
    if (show) results.push(...(await completed(catalogue, show)));
  }
  await verify();
  return results;
}
