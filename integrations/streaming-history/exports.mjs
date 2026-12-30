import { day, parseTitle } from './dated.mjs';

function invalid() {
  throw new Error(
    'Review the CSV format, selected export profile and date order.'
  );
}

// Keep quoted line breaks and escape pairs. Reject partial records to avoid
// shifting a title into a different viewer or date column during folder polling.
export function parseCsv(text) {
  if (
    typeof text !== 'string' ||
    text.length > 64 * 1024 * 1024 ||
    /\uFFFD/u.test(text) ||
    text.includes(String.fromCharCode(0))
  )
    invalid();
  const data = text.replace(/^\uFEFF/u, '');
  const records = [];
  let row = [],
    start = 0,
    quoted = false,
    closed = false,
    field = '',
    cells = 0;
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
      if (field.length > 1024 * 1024 || row.length >= 512 || ++cells > 3000000)
        invalid();
      row.push(field);
      if (c !== ',') {
        if (row.length > 1 || field || closed) {
          if (
            records.length >= 100001 ||
            (records.length && row.length !== records[0].length)
          )
            invalid();
          records.push(row);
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
  if (!records.length) invalid();
  const headers = records[0].map((h) => h.trim().toLowerCase().normalize());
  if (headers.some((h) => !h) || new Set(headers).size !== headers.length)
    invalid();
  return records;
}

function timing(raw, order, utc) {
  const match = raw.match(
    /^(.+?)[ T](\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?\s*(Z|UTC|[+-]\d{2}:?\d{2})?$/
  );
  const observedOn = day(match ? match[1] : raw, order);
  if (!observedOn) return;
  if (!match) return { observedOn };
  const [, , hours, minutes, seconds, fraction, zone] = match;
  if (+hours > 23 || +minutes > 59 || +(seconds ?? 0) > 59) return;
  if (!utc && !zone) return { observedOn };
  const stamp =
    observedOn +
    'T' +
    hours.padStart(2, '0') +
    ':' +
    minutes +
    ':' +
    (seconds ?? '00') +
    (fraction ?? '') +
    (!zone || zone === 'UTC' ? 'Z' : zone);
  if (!Number.isFinite(Date.parse(stamp))) return;
  const observedAt = new Date(stamp).toISOString();
  return { observedOn: observedAt.slice(0, 10), observedAt };
}

function duration(text, prime) {
  if (!text) return;
  const hms = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(text);
  const n =
    prime && /^\d+$/.test(text)
      ? Number(text)
      : !prime && hms
        ? +hms[1] * 3600 + +hms[2] * 60 + +hms[3]
        : 0;
  if (n > 0 && n <= 604800) return n;
}

function titleInfo(title, prime, kind, season, episode) {
  // Some Amazon exports put an episode name before the show. Discard
  // ambiguous hyphen splits instead of guessing the series from fragments.
  const part =
    prime &&
    title.match(
      /^([^–—-]+)-([^–—-]+?)\s*(?:[-–—]\s*)?(?:Season|Temporada)\s+(\d{1,4})$/iu
    );
  if (part && !season && !episode) {
    if (/^(movie|filme)$/iu.test(kind)) return;
    return parseTitle(part[2].trim(), 'Season ' + part[3], part[1].trim());
  }
  const parsed = parseTitle(title, season, episode);
  if (!parsed) return;
  if (parsed.mediaType === 'tv') {
    if (/^(movie|filme)$/iu.test(kind)) return;
    const tail = parsed.episodeTitle?.match(
      /^(.+?)\s*\((?:Episode|Episódio)\s+(\d{1,4})\)$/iu
    );
    if (tail && +tail[2] > 0) {
      if (parsed.episode && parsed.episode !== +tail[2]) return;
      parsed.episode = +tail[2];
      parsed.episodeTitle = tail[1].replace(/^["“](.+)["”]$/u, '$1');
    }
  } else if (/^(movie|filme)$/iu.test(kind)) parsed.mediaType = 'movie';
  else if (/episode|episódio|series|série|season|temporada/iu.test(kind))
    return;
  return parsed;
}

export function readExport(provider, text, config = {}) {
  if (
    !['netflix', 'prime'].includes(provider) ||
    (config.dateOrder !== undefined &&
      !['DMY', 'MDY'].includes(config.dateOrder))
  )
    invalid();
  const prime = provider === 'prime';
  const [header, ...rows] = parseCsv(text);
  const names = header.map((s) =>
    s.trim().normalize().toLowerCase().replace(/[_ ]+/g, ' ')
  );
  function column(...aliases) {
    const hits = names.flatMap((name, i) =>
      aliases.includes(name) ? [i] : []
    );
    if (hits.length > 1) invalid();
    return hits[0];
  }
  const title = column(
    'title',
    'título',
    ...(prime ? ['content title', 'contenttitle'] : [])
  );
  const when = prime
    ? column(
        'playback start datetime (utc)',
        'date watched',
        'data de visualização',
        'playback date',
        'watchdate',
        'viewdate'
      )
    : column('start time', 'date', 'data');
  if (!rows.length || title === undefined || when === undefined) invalid();
  const utc = ['start time', 'playback start datetime (utc)'].includes(
    names[when]
  );
  const profile = column(
    'profile name',
    'profile',
    'profile id',
    'perfil',
    'nome do perfil',
    'profilename',
    'profileid'
  );
  const selected = config.exportProfile?.trim().normalize();
  if (profile !== undefined) {
    const available = new Set(rows.map((r) => r[profile].trim().normalize()));
    if (
      available.has('') ||
      (available.size > 1 && !selected) ||
      (selected && !available.has(selected))
    )
      invalid();
  } else if (
    config.singleProfile !== true ||
    names.some((name) => /profile|viewer|perfil/.test(name))
  )
    invalid();

  const extra = column('supplemental video type');
  const material = column('material type description');
  const auto = column('is autoplay');
  const kind = column('content type', 'contenttype', 'type', 'tipo');
  const seconds = column(prime ? 'seconds viewed' : 'duration');
  const season = column('season', 'temporada', 'season number');
  const episode = column('episode', 'episódio', 'episode number');
  const events = new Map();
  for (const row of rows) {
    const value = (i) => row[i]?.trim().normalize() ?? '';
    if (profile !== undefined && selected && value(profile) !== selected)
      continue;
    if (
      value(extra) ||
      /^(yes|true|1|sim)$/i.test(value(auto)) ||
      (value(material) && !/^(full|feature)$/i.test(value(material))) ||
      /promo|preview|trailer|teaser|live/i.test(value(kind))
    )
      continue;
    const raw = value(title).replace(/\s+/gu, ' ');
    if (
      !raw ||
      raw.length > 220 ||
      value(when).length > 128 ||
      /^not available$/i.test(raw)
    )
      continue;
    const stamp = timing(value(when), config.dateOrder, utc);
    if (!stamp) continue;
    const metadata = titleInfo(
      raw,
      prime,
      value(kind),
      value(season),
      value(episode)
    );
    if (!metadata) continue;
    const playedSeconds = duration(value(seconds), prime);
    if (value(seconds) && !playedSeconds) continue;
    const entry = { ...metadata, ...stamp };
    const identity = JSON.stringify(entry);
    if (playedSeconds) entry.playedSeconds = playedSeconds;
    if (
      events.has(identity) &&
      events.get(identity).playedSeconds !== entry.playedSeconds
    )
      invalid();
    events.set(identity, entry);
  }
  return [...events.values()];
}
