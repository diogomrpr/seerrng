import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readDated } from './dated.mjs';

let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND'],
  });
});
after(async () => browser?.close());

const netflix = 'https://www.netflix.com/viewingactivity';
const prime = 'https://www.primevideo.com/settings/watch-history';
async function fixture(t, url, body) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route('**/*', (route) =>
    route.request().url() === url
      ? route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<!DOCTYPE html><body>' + body + '</body>',
        })
      : route.abort()
  );
  await page.goto(url);
  return page;
}

const row = (date, title) =>
  '<li class="retableRow"><div class="col date">' +
  date +
  '</div><div class="col title"><a>' +
  title +
  '</a></div></li>';
test('Netflix retains the exact day and Portuguese and English episode labels', async (t) => {
  const page = await fixture(
    t,
    netflix,
    '<ul>' +
      row('30/12/26', 'Vento: Temporada 3: “O Rio”') +
      row('December 29, 2026', 'Harbor: Season 2: Episode 7 - Pier') +
      row('28 de março de 2026', 'Harbor S01E04') +
      row('2024-02-29', 'Harbor<span hidden>Private</span>') +
      row('2024-02-29', 'Harbor') +
      row('2024-02-29', 'Trailer: Harbor') +
      row('2025-02-29', 'Invalid') +
      row('05/04/26', 'Ambiguous') +
      row('12/25/26', 'Teaser: Secret') +
      '<li class="retableRow" hidden><div class="col date">2024-02-29</div><div class="col title">Hidden</div></li></ul>'
  );
  assert.deepEqual(await readDated(page, 'netflix'), [
    {
      mediaType: 'tv',
      title: 'Vento',
      season: 3,
      episodeTitle: 'O Rio',
      observedOn: '2026-12-30',
    },
    {
      mediaType: 'tv',
      title: 'Harbor',
      season: 2,
      episode: 7,
      episodeTitle: 'Pier',
      observedOn: '2026-12-29',
    },
    {
      mediaType: 'tv',
      title: 'Harbor',
      season: 1,
      episode: 4,
      observedOn: '2026-03-28',
    },
    { title: 'Harbor', observedOn: '2024-02-29' },
  ]);
});

test('date order is explicit and hidden, relative, impossible and mismatched dates are skipped', async (t) => {
  const page = await fixture(
    t,
    netflix,
    '<ul>' +
      row('03/04/24', 'Morning') +
      row('31/04/24', 'Invalid') +
      row('Yesterday', 'Skip') +
      row('Hoje', 'Skip') +
      row('01/01/2025', '<span hidden>Skip</span>') +
      '</ul>'
  );
  assert.deepEqual(await readDated(page, 'netflix'), []);
  assert.deepEqual(await readDated(page, 'netflix', { dateOrder: 'DMY' }), [
    { title: 'Morning', observedOn: '2024-04-03' },
  ]);
  assert.deepEqual(await readDated(page, 'netflix', { dateOrder: 'MDY' }), [
    { title: 'Morning', observedOn: '2024-03-04' },
  ]);
});

test('Prime groups visible episodes by day and skips collapsed groups and trailer rows', async (t) => {
  const page = await fixture(
    t,
    prime,
    `
    <div data-automation-id="activity-history-items"><ul><li>
      <h2 data-automation-id="wh-date-4">terça-feira, 12 de maio de 2026</h2>
      <ul><li><a href="/detail/show">Carros - Temporada 2</a>
        <div data-automation-id="wh-episode-list"><div>
          <p>Episódio 4: O Começo</p><p>Episódio 5</p>
          <p hidden>Episódio 6</p><p>Trailer</p>
        </div></div></li>
        <li><a href="/detail/other">Hidden Show</a><button aria-expanded="false">Episodes</button></li>
      </ul>
    </li></ul></div>
    <div data-testid="activity-history-item"><time>Watched on May 10, 2026</time>
      <a href="/detail/movie"><img alt="ignored"></a><a href="/detail/movie">Second Film (2021)</a>
    </div>
    <div data-testid="activity-history-item"><time>May 8, 2026</time><time>May 9, 2026</time>
    <a href="/detail/ignored">Ambiguous</a></div>`
  );
  assert.deepEqual(await readDated(page, 'prime'), [
    {
      mediaType: 'tv',
      title: 'Carros',
      season: 2,
      episode: 4,
      episodeTitle: 'O Começo',
      observedOn: '2026-05-12',
    },
    {
      mediaType: 'tv',
      title: 'Carros',
      season: 2,
      episode: 5,
      observedOn: '2026-05-12',
    },
    { title: 'Second Film', year: 2021, observedOn: '2026-05-10' },
  ]);
});

test('provider and path are checked, custom visible labels work, selector injection and unbounded action counts fail', async (t) => {
  const page = await fixture(
    t,
    prime,
    '<section><b>15 Sep 2025</b><div><i>English</i><em>Season 2</em><strong>Evening</strong></div></section>'
  );
  const selectors = {
    group: 'section',
    row: 'div',
    date: 'b',
    title: 'i',
    season: 'em',
    episode: 'strong',
  };
  assert.deepEqual(await readDated(page, 'prime', { selectors }), [
    {
      mediaType: 'tv',
      title: 'English',
      season: 2,
      episodeTitle: 'Evening',
      observedOn: '2025-09-15',
    },
  ]);
  await assert.rejects(readDated(page, 'netflix'), /history page/);
  await assert.rejects(readDated(page, 'disney'), /settings/);
  await assert.rejects(
    readDated(page, 'prime', { selectors: { row: 'div >> text=x' } }),
    /selector/
  );
  await assert.rejects(
    readDated(page, 'prime', { selectors: { maxExpansions: 5 } }),
    /settings/
  );
  const wrong = await fixture(t, 'https://www.netflix.com/browse', '');
  await assert.rejects(readDated(wrong, 'netflix'), /history page/);
});

test('Netflix show more is off by default and bounded when explicitly enabled', async (t) => {
  const page = await fixture(
    t,
    netflix,
    '<ul>' +
      row('13/12/2025', 'First') +
      '</ul><button type="button">Mostrar mais</button>'
  );
  await page.evaluate(
    (html) => {
      document.querySelector('button').onclick = () =>
        document.querySelector('ul').insertAdjacentHTML('beforeend', html);
    },
    row('12/12/2025', 'Second')
  );
  assert.equal((await readDated(page, 'netflix')).length, 1);
  assert.equal(
    (await readDated(page, 'netflix', { selectors: { maxExpansions: 1 } }))
      .length,
    2
  );
  assert.equal(await page.locator('li').count(), 2);
});

test('numeric fields identify an episode and forms are never submitted to expand the list', async (t) => {
  const page = await fixture(
    t,
    netflix,
    `
    <article><b>18 de dez. de 2025</b><i>Harbor</i><em>2</em><strong>4</strong></article>
    <form><button>Show More</button></form>
  `
  );
  const selectors = {
    row: 'article',
    date: 'b',
    title: 'i',
    season: 'em',
    episode: 'strong',
    maxExpansions: 1,
  };
  assert.deepEqual(await readDated(page, 'netflix', { selectors }), [
    {
      mediaType: 'tv',
      title: 'Harbor',
      season: 2,
      episode: 4,
      observedOn: '2025-12-18',
    },
  ]);
  assert.equal(page.url(), netflix);
});
