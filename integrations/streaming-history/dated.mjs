// Public history pages change independently of the services' data exports.
// Keep the observed date as a calendar day. No clock time or completion is implied.
const presets = {
  netflix: {
    origin: 'https://www.netflix.com',
    path: /^\/(?:viewingactivity|settings\/viewingactivity)(?:\/|$)/,
    row: 'li.retableRow, [data-uia="viewing-activity-row"]',
    title: '.col.title, [data-uia="viewing-activity-title"]',
    date: '.col.date, [data-uia="viewing-activity-date"], time',
  },
  prime: {
    origin: 'https://www.primevideo.com',
    path: /^\/settings\/watch-history\/?$/,
    row: '[data-testid="activity-history-item"], [data-automation-id="activity-history-items"] > ul > li > ul > li',
    title: 'a[href*="/detail/"], [data-testid="activity-history-title"]',
    date: '[data-automation-id^="wh-date"], [data-testid^="wh-date"], [data-testid="activity-history-date"], time',
    group:
      '[data-testid="activity-history-group"], [data-automation-id="activity-history-items"] > ul > li',
    episode:
      '[data-automation-id^="wh-episode"] > div > p, [data-testid="activity-history-episode"]',
  },
};
const normalized = (text) =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const months = new Map();
for (const locale of ['pt-PT', 'en-US']) {
  for (let i = 0; i < 12; i++) {
    const name = normalized(
      new Date(Date.UTC(2020, i, 1)).toLocaleString(locale, {
        month: 'long',
        timeZone: 'UTC',
      })
    );
    months.set(name, i + 1);
    months.set(name.slice(0, 3), i + 1);
  }
}
months.set('sept', 9);
export function day(text, order) {
  const clean = normalized(text)
    .replace(
      /^(?:(?:watched|viewed) (?:on )?|visto (?:a |em )?|(?:assistido|viu|assistiu) (?:a |em )?)/,
      ''
    )
    .replace(
      /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|(?:segunda|terca|quarta|quinta|sexta)(?:-feira)?|sabado|domingo),? /,
      ''
    )
    .replace(/ de /g, ' ')
    .replace(/\.|,/g, '');
  let y, m, d;
  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const local = clean.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  const dm = clean.match(/^(\d{1,2}) ([a-z]+) (\d{4})$/);
  const md = clean.match(/^([a-z]+) (\d{1,2}) (\d{4})$/);
  if (iso) [, y, m, d] = iso.map(Number);
  else if (local) {
    const [, a, b, year] = local.map(Number);
    y = local[3].length === 2 ? (year < 90 ? 2000 : 1900) + year : year;
    if (order === 'DMY' || (!order && (a > 12 || a === b))) [d, m] = [a, b];
    else if (order === 'MDY' || (!order && b > 12)) [m, d] = [a, b];
    else return;
  } else if (dm || md) {
    y = Number((dm ?? md)[3]);
    m = months.get(dm ? dm[2] : md[1]);
    d = Number(dm ? dm[1] : md[2]);
  } else return;
  if (!m || y < 1997 || y > new Date().getUTCFullYear() + 1) return;
  const actual = new Date(Date.UTC(y, m - 1, d));
  if (actual.getUTCMonth() === m - 1 && actual.getUTCDate() === d)
    return actual.toISOString().slice(0, 10);
}

const positive = (n) => Number.isSafeInteger(n) && n > 0 && n <= 10000;
function cleanLabel(value) {
  return (
    value &&
    value.length <= 200 &&
    !/\p{Cc}|@|:\/\/|^www\.|^\/|^javascript:|^blob:|^data:/iu.test(value)
  );
}

export function parseTitle(raw, seasonText, episodeText) {
  if (raw.length > 220 || seasonText?.length > 32 || episodeText?.length > 220)
    return;
  const seasonPart = /^\d{1,4}$/.test(seasonText)
    ? 'Season ' + seasonText
    : seasonText;
  const episodePart = /^\d{1,4}$/.test(episodeText)
    ? 'Episode ' + episodeText
    : episodeText;
  const joined = [raw, seasonPart, episodePart].filter(Boolean).join(': ');
  if (
    /\b(?:trailers?|teasers?|previews?|antevisão|pré-visualização|prévia|extras?)\b/iu.test(
      joined
    )
  )
    return;
  const coordinate = joined.match(
    /^(.+?)(?:\s*[:·–—-]\s*|\s+)(?:season|temporada|[ST])\s*(\d{1,4})\s*(?:[:·–—-]\s*)?(.*)$/iu
  );
  if (coordinate) {
    const [, title, number, detail] = coordinate;
    const season = Number(number);
    if (!cleanLabel(title) || !positive(season) || !detail) return;
    const item = { mediaType: 'tv', title, season };
    const match = detail.match(
      /^(?:episode|episódio|ep\.?|e)\s*(\d{1,4})(?=$|\s|[:·–—-])(?:\s*[:·–—-]?\s*(.*))?$/iu
    );
    if (match) {
      if (!positive(Number(match[1]))) return;
      item.episode = Number(match[1]);
    }
    const label = (match ? match[2] : detail)?.replace(/^["“](.+)["”]$/u, '$1');
    if (label) {
      if (
        !cleanLabel(label) ||
        /^(?:\d+|\d+ (?:episodes?|episódios?)(?: watched| vistos)?)$/iu.test(
          label
        )
      )
        return;
      item.episodeTitle = label;
    }
    return item;
  }
  if (episodeText || seasonText || !cleanLabel(raw)) return;
  if (/\b(?:miniseries|limited series|minissérie|série limitada)\b/iu.test(raw))
    return;
  const year = raw.match(/^(.+) \(((?:19|20)\d{2})\)$/);
  return year ? { title: year[1], year: Number(year[2]) } : { title: raw };
}

function rowsInDocument(nodes, selectors) {
  const visible = (el) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    el.getClientRects().length;
  function labels(root, selector) {
    if (!root || !selector) return [];
    return [
      ...new Set(
        [...root.querySelectorAll(selector)]
          .filter(visible)
          .map((e) => e.innerText?.trim().normalize().replace(/\s+/gu, ' '))
          .filter(Boolean)
      ),
    ];
  }
  const rows = [];
  for (const row of nodes.slice(0, 2000)) {
    if (!visible(row)) continue;
    const titles = labels(row, selectors.title);
    const seasons = labels(row, selectors.season);
    if (titles.length !== 1 || seasons.length > 1) continue;
    let dates = labels(row, selectors.date);
    if (!dates.length && selectors.group)
      dates = labels(row.closest(selectors.group), selectors.date);
    if (dates.length !== 1) continue;
    const names = labels(row, selectors.episode);
    if (
      !names.length &&
      row.querySelector('input[type="checkbox"], [aria-expanded="false"]')
    )
      continue;
    for (const name of names.length ? names : [undefined]) {
      if (rows.length >= 2000) return rows;
      rows.push({
        date: dates[0],
        title: titles[0],
        season: seasons[0],
        episode: name,
      });
    }
  }
  return rows;
}

export async function readDated(page, provider, config = {}) {
  const preset = Object.hasOwn(presets, provider) && presets[provider];
  const options = config.selectors ?? {};
  const max = options.maxExpansions ?? 0;
  if (
    !preset ||
    !Number.isInteger(max) ||
    max < 0 ||
    max > 3 ||
    (config.dateOrder !== undefined &&
      !['DMY', 'MDY'].includes(config.dateOrder))
  )
    throw new Error('Invalid dated activity settings.');
  const selectors = {};
  for (const name of ['row', 'date', 'group', 'title', 'season', 'episode']) {
    const value = options[name] ?? preset[name];
    if (value === undefined) continue;
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      value.length > 500 ||
      value.includes('>>')
    )
      throw new Error('Invalid activity selector.');
    selectors[name] = value;
  }
  const verify = () => {
    const url = new URL(page.url());
    if (url.origin !== preset.origin || !preset.path.test(url.pathname))
      throw new Error('Expected the provider history page.');
  };
  verify();
  const locator = page
    .locator('css=' + selectors.row)
    .filter({ visible: true });
  await locator.first().waitFor({ state: 'visible', timeout: 8000 });
  const result = new Map();
  for (let i = 0; i <= max; i++) {
    verify();
    const records = await locator.evaluateAll(rowsInDocument, selectors);
    for (const record of records) {
      const observedOn = day(record.date, config.dateOrder);
      if (!observedOn) continue;
      const title = parseTitle(record.title, record.season, record.episode);
      if (!title) continue;
      const entry = { ...title, observedOn };
      result.set(JSON.stringify(entry), entry);
    }
    if (i === max || !records.length) break;
    const previous = await locator.count();
    if (provider === 'netflix') {
      const more = page.getByRole('button', {
        name: /^(Show More|Mostrar mais)$/i,
      });
      if (
        (await more.count()) !== 1 ||
        !(await more.isVisible()) ||
        !(await more.isEnabled())
      )
        break;
      if (!(await more.evaluate((b) => b.tagName === 'BUTTON' && !b.form)))
        break;
      await more.click({ timeout: 3000 });
    } else {
      await locator.last().scrollIntoViewIfNeeded({ timeout: 3000 });
    }
    try {
      await locator.nth(previous).waitFor({ state: 'visible', timeout: 3500 });
    } catch (error) {
      if (error.name !== 'TimeoutError') throw error;
      break;
    }
  }
  verify();
  return [...result.values()];
}
