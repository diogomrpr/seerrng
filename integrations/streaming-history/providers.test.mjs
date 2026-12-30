import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readActivity, urls } from './providers.mjs';
import { verifyViewer } from './runner.mjs';

let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND'],
  });
});
after(async () => browser?.close());

async function fixture(t, provider, html) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route('**/*', (r) =>
    r.request().url() === urls[provider]
      ? r.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<!DOCTYPE html><body>' + html + '</body>',
        })
      : r.abort()
  );
  await page.goto(urls[provider]);
  return page;
}

test('Netflix and Prime profile pages produce stable day activity, never watched flags', async (t) => {
  for (const [provider, html] of [
    [
      'netflix',
      '<li class="retableRow"><div class="col title">Norte: Temporada 2: O início</div><div class="col date">15/12/2024</div></li>',
    ],
    [
      'prime',
      '<li data-testid="activity-history-item"><a href="/detail/private?session=ignored">Norte: Temporada 2: O início</a><time>2024-12-15</time></li>',
    ],
  ]) {
    const page = await fixture(t, provider, html);
    const events = await readActivity(page, provider);
    assert.equal(events.length, 1);
    const [item] = events;
    assert.equal(item.provider, provider);
    assert.equal(item.observedOn, '2024-12-15');
    assert.equal(item.event, 'activity');
    assert.equal(item.media.season, 2);
    assert.equal(item.media.episodeTitle, 'O início');
    assert.deepEqual(await readActivity(page, provider), events);
    assert.doesNotMatch(
      JSON.stringify(item),
      /ignored|private|observedAt|positionSeconds/
    );
    const [mapped] = await readActivity(page, provider, {
      mappings: {
        'Norte S2 O início': {
          tmdbId: 71,
          mediaType: 'tv',
          season: 2,
          episode: 2,
        },
      },
    });
    assert.equal(mapped.media.tmdbId, 71);
  }
});

test('Apple shelf only emits measured offsets, skips complete, hidden, recommendation and queue-only items', async (t) => {
  const movie = (name, at) =>
    '<li><a href="/pt/movie/abc"><h3>' +
    name +
    '</h3></a><span data-testid="position">' +
    at +
    '</span><span data-testid="duration">1:10:00</span></li>';
  const page = await fixture(
    t,
    'apple',
    '<section><h2>Continuar a ver</h2><ul>' +
      movie('Os Mares', '12:34') +
      movie('Final', '1:10:00') +
      '<div hidden>' +
      movie('Hidden', '01:02') +
      '</div>' +
      '<li><a href="/movie/up-next"><h3>Queue</h3></a></li></ul></section>' +
      '<section><h2>Suggestions</h2><ul>' +
      movie('Other', '13:25') +
      '</ul></section>'
  );
  const events = await readActivity(page, 'apple');
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'resume');
  assert.equal(events[0].media.title, 'Os Mares');
  assert.equal(events[0].positionSeconds, 754);
  assert.equal(events[0].durationSeconds, 4200);
  assert.equal(
    (await readActivity(page, 'apple'))[0].sessionId,
    events[0].sessionId
  );
  await assert.rejects(readActivity(page, 'disney'));
});

test('Disney shelf accepts a measured percentage with no invented seconds and refuses mixed evidence', async (t) => {
  const row = (ep, pct) =>
    '<li><h3>North</h3><span data-testid="episode">T2 E' +
    ep +
    '</span><progress max="100" value="' +
    pct +
    '"></progress></li>';
  const page = await fixture(
    t,
    'disney',
    '<section data-testid="continue-watching"><ul>' +
      row(1, 0) +
      row(2, 62) +
      row(3, 100) +
      row(4, 10) +
      row(4, 12) +
      '</ul></section>'
  );
  const events = await readActivity(page, 'disney');
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'resume');
  assert.equal(events[0].progressPercent, 62);
  assert.equal(events[0].media.episode, 2);
  assert.equal(events[0].positionSeconds, undefined);
  assert.equal(events[0].durationSeconds, undefined);
  await page.setContent(
    '<section><h2>Watchlist</h2>' + row(1, 15) + '</section>'
  );
  assert.deepEqual(await readActivity(page, 'disney'), []);
});

test('checks the active profile before reading with no manual selector and rejects chooser labels', async (t) => {
  const page = await fixture(
    t,
    'netflix',
    '<header><div data-uia="active-profile-name">Example</div></header>'
  );
  const config = { provider: 'netflix', expectedProfile: 'Example' };
  const verify = () => verifyViewer(page, config, urls.netflix);
  const route = await verify();
  await page.setContent(
    '<header><div data-testid="active-profile"><img width="80" height="80" alt="Example"></div></header>'
  );
  assert.equal(await verify(), route);
  await page.setContent(
    '<header><div data-testid="active-profile-name">Someone else</div><p>Example</p></header>'
  );
  await assert.rejects(verify(), /active profile/);
  await page.setContent(
    '<div role="listbox"><div data-testid="active-profile-name">Example</div></div>'
  );
  await assert.rejects(verify(), /active profile/);
});
