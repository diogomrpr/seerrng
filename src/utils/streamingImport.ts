// Browser-only counterpart of integrations/streaming-history/{exports,dated}.mjs.
// Docker excludes those optional Node clients. Never return the raw CSV rows.
export type ImportProvider = 'prime' | 'hbo';

interface Media {
  mediaType: 'movie' | 'tv';
  title: string;
  year?: number;
  season?: number;
  episode?: number;
  episodeTitle?: string;
}

interface HistoryRecord {
  media: Media;
  observedOn: string;
  observedAt?: string;
  playedSeconds?: number;
}

const maxBytes = 5 * 1024 * 1024;
const maxRows = 10_000;

export class HistoryFormatError extends Error {}

function invalid(): never {
  // The caller supplies localized guidance. Keep the exception free of data.
  throw new HistoryFormatError();
}

function csvRows(text: string) {
  if (
    typeof text !== 'string' ||
    !text ||
    text.length > maxBytes ||
    new TextEncoder().encode(text).length > maxBytes ||
    /\uFFFD/u.test(text) ||
    text.includes(String.fromCharCode(0))
  )
    invalid();

  const data = text.replace(/^\uFEFF/u, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let start = 0;
  let quoted = false;
  let closed = false;
  let field = '';
  for (let i = 0; i <= data.length; i++) {
    const c = data[i];
    if (quoted) {
      if (c === undefined) invalid();
      if (c === '"') {
        field += data.slice(start, i);
        if (data[i + 1] === '"') {
          field += '"';
          start = ++i + 1;
        } else {
          quoted = false;
          closed = true;
        }
      }
      continue;
    }
    if (c === undefined || c === ',' || c === '\r' || c === '\n') {
      if (!closed) field = data.slice(start, i);
      if (row.length >= 256) invalid();
      row.push(field);
      if (c !== ',') {
        if (row.length > 1 || field || closed) {
          if (
            rows.length > maxRows ||
            (rows.length && row.length !== rows[0].length)
          )
            invalid();
          rows.push(row);
        }
        row = [];
        if (c === '\r' && data[i + 1] === '\n') i++;
      }
      start = i + 1;
      field = '';
      closed = false;
    } else if (closed) invalid();
    else if (c === '"') {
      if (start !== i) invalid();
      quoted = true;
      start = i + 1;
    }
  }
  if (rows.length < 2) invalid();
  return rows;
}

const normalized = (s: string) =>
  s.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

function inspect(provider: ImportProvider, text: string) {
  if (provider !== 'prime' && provider !== 'hbo') invalid();
  const [header, ...rows] = csvRows(text);
  const names = header.map((cell) => normalized(cell).replace(/[_ ]+/g, ' '));
  if (names.includes('') || new Set(names).size !== names.length) invalid();

  function column(...aliases: string[]) {
    const hits = names.flatMap((name, i) =>
      aliases.includes(name) ? [i] : []
    );
    if (hits.length > 1) invalid();
    return hits[0] ?? -1;
  }
  // Common HBO Max CSV columns are an explicit input convention, not a
  // claim that the service supplies this format.
  const title = column(
    'title',
    'titulo',
    'content title',
    'contenttitle',
    'titulo do conteudo'
  );
  const date =
    provider === 'prime'
      ? column(
          'playback start datetime (utc)',
          'date watched',
          'data de visualizacao',
          'playback date',
          'watchdate',
          'viewdate'
        )
      : column('date', 'data', 'date watched', 'data de visualizacao');
  if (title < 0 || date < 0) invalid();
  const profile = column(
    'profile',
    'profile name',
    'profilename',
    'profile id',
    'profileid',
    'perfil',
    'nome do perfil',
    'nome de perfil',
    'id do perfil',
    'id de perfil'
  );
  if (
    names.some((name, i) => i !== profile && /profile|viewer|perfil/.test(name))
  )
    invalid();
  const profiles = new Map<string, string>();
  if (profile >= 0) {
    for (const row of rows) {
      const name = row[profile].trim().normalize();
      if (!name || name.length > 200 || /\p{Cc}/u.test(name)) invalid();
      // Do not merge two distinct source labels that look identical here.
      if (profiles.has(name) && profiles.get(name) !== row[profile]) invalid();
      profiles.set(name, row[profile]);
    }
  }
  return {
    profiles: [...profiles.keys()],
    hasProfileColumn: profile >= 0,
    rows,
    utc: names[date] === 'playback start datetime (utc)',
    columns: {
      title,
      date,
      profile,
      year: column('year', 'ano'),
      season: column(
        'season',
        'season number',
        'temporada',
        'numero da temporada'
      ),
      episode: column(
        'episode',
        'episode number',
        'episodio',
        'numero do episodio'
      ),
      episodeTitle: column('episode title', 'titulo do episodio'),
      kind: column(
        'content type',
        'contenttype',
        'type',
        'tipo',
        'tipo de conteudo'
      ),
      seconds: column('seconds viewed', 'segundos vistos'),
      extra: column('supplemental video type'),
      material: column('material type description'),
      autoplay: column('is autoplay'),
    },
  };
}

/**
 * Inspect a UTF-8 CSV of up to 5 MiB and 10,000 data rows. Example headers
 * include `Profile Name,Title,Playback Start Datetime (UTC),Seconds Viewed`
 * for Prime and `Perfil,Título,Data,Temporada,Episódio` for HBO Max.
 * The profile column can be Profile, Profile Name, ProfileName, Profile ID,
 * ProfileId, Perfil, Nome do perfil, Nome de perfil, ID do perfil or ID de perfil.
 * Always select one listed profile or explicitly confirm a single-viewer
 * file when there is no profile column.
 */
export function inspectHistory(provider: ImportProvider, text: string) {
  const { profiles, hasProfileColumn } = inspect(provider, text);
  return { profiles, hasProfileColumn };
}

const months = new Map<string, number>();
for (const locale of ['pt-PT', 'en-US']) {
  const formatter = new Intl.DateTimeFormat(locale, {
    month: 'long',
    timeZone: 'UTC',
  });
  for (let i = 0; i < 12; i++) {
    const name = normalized(formatter.format(Date.UTC(2020, i, 1)));
    months.set(name, i + 1);
    months.set(name.slice(0, 3), i + 1);
  }
}
months.set('sept', 9);

function day(text: string) {
  const clean = normalized(text)
    .replace(
      /^(?:(?:watched|viewed) (?:on )?|(?:visto|assistido|viu|assistiu) (?:a |em )?)/,
      ''
    )
    .replace(
      /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|(?:segunda|terca|quarta|quinta|sexta)(?:-feira)?|sabado|domingo),? /,
      ''
    )
    .replace(/ de /g, ' ')
    .replace(/([a-z])[.,]/g, '$1')
    .replace(/(\d), /g, '$1 ');
  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const local = clean.match(/^(\d{1,2})([/-])(\d{1,2})\2(\d{2}|\d{4})$/);
  const dm = clean.match(/^(\d{1,2}) ([a-z]+) (\d{4})$/);
  const named = dm ?? clean.match(/^([a-z]+) (\d{1,2}) (\d{4})$/);
  let y, m, d;
  if (iso) [, y, m, d] = iso.map(Number);
  else if (local) {
    d = Number(local[1]);
    m = Number(local[3]);
    y = Number(local[4]);
    if (local[4].length === 2) y += y < 90 ? 2000 : 1900;
  } else if (named) {
    y = Number(named[3]);
    m = months.get(named[dm ? 2 : 1]);
    d = Number(named[dm ? 1 : 2]);
  } else return;
  if (!m || y < 1997 || y > new Date().getUTCFullYear() + 1) return;
  const actual = new Date(Date.UTC(y, m - 1, d));
  if (actual.getUTCMonth() === m - 1 && actual.getUTCDate() === d)
    return actual.toISOString().slice(0, 10);
}

function timing(raw: string, utc: boolean) {
  if (raw.length > 128) return;
  const match = raw.match(
    /^(.+?)[ T](\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?\s*(Z|UTC|[+-]\d{2}:?\d{2})?$/
  );
  const observedOn = day(match ? match[1] : raw);
  if (!observedOn) return;
  if (!match) return { observedOn };
  const [, , hours, minutes, seconds = '00', fraction = '', zone] = match;
  if (+hours > 23 || +minutes > 59 || +seconds > 59) return;
  // A clock without a documented time zone cannot identify an instant.
  if (!utc && !zone) return { observedOn };
  const suffix =
    !zone || zone === 'UTC' ? 'Z' : zone.replace(/^([+-]\d\d)(\d\d)$/, '$1:$2');
  const stamp =
    observedOn +
    'T' +
    hours.padStart(2, '0') +
    ':' +
    minutes +
    ':' +
    seconds +
    fraction.slice(0, 4) +
    suffix;
  const instant = Date.parse(stamp);
  if (!Number.isFinite(instant) || instant > Date.now()) return;
  const observedAt = new Date(instant).toISOString();
  return { observedOn: observedAt.slice(0, 10), observedAt };
}

const cleanLabel = (label: string) =>
  !!label &&
  label.length <= 200 &&
  !/\p{Cc}|@|:\/\/|^www\.|^\/|^javascript:|^blob:|^data:/iu.test(label);

type Field = keyof ReturnType<typeof inspect>['columns'];

function identify(
  provider: ImportProvider,
  value: (key: Field) => string
): Media | undefined {
  let title = value('title').replace(/\s+/gu, ' ');
  const kind = value('kind');
  let season = value('season');
  let episode = value('episode');
  let episodeTitle = value('episodeTitle');
  if (
    !title ||
    title.length > 220 ||
    season.length > 32 ||
    episode.length > 220 ||
    /^not available$/i.test(title) ||
    /\b(?:trailers?|teasers?|previews?|antevisão|pré-visualização|prévia|extras?)\b/iu.test(
      [title, episodeTitle, episode].join(' ')
    )
  )
    return;

  // Prime can put the episode name first. Never guess a split across
  // multiple hyphens or accept conflicting episode coordinates.
  const part =
    provider === 'prime' &&
    title.match(
      /^([^–—-]+)-([^–—-]+?)\s*(?:[-–—]\s*)?(?:Season|Temporada)\s+(\d{1,4})$/iu
    );
  const embedded = title.match(
    /^(.+?)(?:\s*[:·–—-]\s*|\s+)(?:season|temporada|[ST])\s*(\d{1,4})\s*(?:[:·–—-]\s*)?(.*)$/iu
  );
  if (part || embedded) {
    if (season || episode || episodeTitle) return;
    if (part) {
      title = part[2].trim();
      season = part[3];
      episodeTitle = part[1].trim();
    } else if (embedded) {
      title = embedded[1].trim();
      season = embedded[2];
      const detail = embedded[3];
      const numbered = detail.match(
        /^(?:episode|episódio|ep\.?|e)\s*(\d{1,4})(?=$|\s|[:·–—-])(?:\s*[:·–—-]?\s*(.*))?$/iu
      );
      const tail = detail.match(
        /^(.+?)\s*\((?:Episode|Episódio)\s+(\d{1,4})\)$/iu
      );
      episode = numbered?.[1] ?? tail?.[2] ?? '';
      episodeTitle = numbered ? (numbered[2] ?? '') : (tail?.[1] ?? detail);
    }
  }
  const datedTitle = title.match(/^(.+) \(((?:19|20)\d{2})\)$/);
  if (datedTitle) title = datedTitle[1];
  if (!cleanLabel(title)) return;
  const year = value('year') || datedTitle?.[2];
  if (
    year &&
    (!/^(?:18|19|20|21)\d\d$/.test(year) ||
      (datedTitle && year !== datedTitle[2]))
  )
    return;
  const base = { title, ...(year && { year: Number(year) }) };
  if (!season && !episode && !episodeTitle) {
    if (
      /episode|episódio|series|série|season|temporada|^tv$/iu.test(kind) ||
      /\b(?:season|temporada|epis[oó]dio|episode|miniseries|limited series|minissérie|série limitada)\b/iu.test(
        title
      )
    )
      return;
    return { mediaType: 'movie', ...base };
  }
  if (
    /^(movie|filme)$/iu.test(kind) ||
    !/^\d{1,4}$/.test(season) ||
    !Number(season)
  )
    return;
  if (episode && (!/^\d{1,4}$/.test(episode) || !Number(episode))) return;
  episodeTitle = episodeTitle.replace(/^["“](.+)["”]$/u, '$1');
  if (
    (!episode && !episodeTitle) ||
    (episodeTitle &&
      (!cleanLabel(episodeTitle) ||
        /^(?:\d+|\d+ (?:episodes?|episódios?)(?: watched| vistos)?)$/iu.test(
          episodeTitle
        )))
  )
    return;
  return {
    mediaType: 'tv',
    ...base,
    season: Number(season),
    ...(episode && { episode: Number(episode) }),
    ...(episodeTitle && { episodeTitle }),
  };
}

export function parseHistory(
  provider: ImportProvider,
  text: string,
  profile?: string,
  confirmedSingleProfile = false,
  today = new Date().toISOString().slice(0, 10)
): { records: HistoryRecord[]; skipped: number } {
  const { profiles, hasProfileColumn, rows, columns, utc } = inspect(
    provider,
    text
  );
  const selected = profile?.trim().normalize();
  if (
    hasProfileColumn
      ? !selected || !profiles.includes(selected)
      : confirmedSingleProfile !== true || selected
  )
    invalid();

  const events = new Map<string, HistoryRecord>();
  let count = 0;
  for (const row of rows) {
    const value = (key: Field) => row[columns[key]]?.trim().normalize() ?? '';
    if (hasProfileColumn && value('profile') !== selected) continue;
    count++;
    if (
      value('extra') ||
      /^(yes|true|1|sim)$/i.test(value('autoplay')) ||
      (value('material') && !/^(full|feature)$/i.test(value('material'))) ||
      /promo|preview|trailer|teaser|live/i.test(value('kind'))
    )
      continue;
    const when = timing(value('date'), utc);
    if (!when || (!when.observedAt && when.observedOn > today)) continue;
    const media = identify(provider, value);
    if (!media) continue;
    const raw = value('seconds');
    if (raw && (!/^\d{1,6}$/.test(raw) || +raw < 1 || +raw > 604800)) continue;
    const record: HistoryRecord = { media, ...when };
    const identity = JSON.stringify(record);
    if (raw) record.playedSeconds = Number(raw);
    const previous = events.get(identity);
    if (previous?.playedSeconds !== undefined) {
      if (record.playedSeconds === undefined) continue;
      if (previous.playedSeconds !== record.playedSeconds) invalid();
    }
    events.set(identity, record);
  }
  // Skipped counts refer only to this viewer, including duplicate observations.
  return { records: [...events.values()], skipped: count - events.size };
}
