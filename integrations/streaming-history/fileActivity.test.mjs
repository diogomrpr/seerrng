import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileActivity } from './fileActivity.mjs';

const config = {
  exportProfile: 'Alice',
  columns: {
    profile: 'Viewer',
    date: 'Watched',
    title: 'Title',
    season: 'Season',
    episode: 'Episode',
    completed: 'Finished',
    playedSeconds: 'Seconds',
  },
};
const header = 'Viewer,Watched,Title,Season,Episode,Finished,Seconds\n';
test('custom dated exports allow explicit completion only with a real timestamp and exact viewer', () => {
  const text =
    header +
    [
      'Alice,2024-05-01,Film,,,true,220',
      'Alice,2024-05-01T22:30:50+01:00,Show,3,7,true,3000',
      'Alice,2024-05-01T23:30:00Z,Show,3,7,false,321',
      'Bob,2024-05-01T20:30:50Z,Other,,,true,61',
      'Alice,2024-05-01,Trailer: Other,,,false,30',
      'Alice,2024-02-31,Invalid,,,true,900',
    ].join('\n');
  for (const provider of ['apple', 'disney']) {
    const events = readFileActivity(text, provider, config);
    assert.deepEqual(
      events.map((x) => x.event),
      ['activity', 'complete', 'activity']
    );
    assert.equal(events[0].observedAt, undefined);
    assert.equal(events[1].observedAt, '2024-05-01T21:30:50.000Z');
    assert.equal(events[1].media.episode, 7);
    assert.equal(events[2].playedSeconds, 321);
    assert.doesNotMatch(JSON.stringify(events), /Alice|Bob|Other|Invalid/);
    assert.deepEqual(readFileActivity(text, provider, config), events);
  }
});
test('refuses guessed columns, silent profile mixes and conflicting sources', () => {
  const csv = header + 'Alice,2024-06-01,Film,,,true,123\n';
  assert.throws(() =>
    readFileActivity(csv, 'disney', {
      ...config,
      columns: { date: 'Watched', title: 'Title' },
      singleProfile: true,
    })
  );
  assert.throws(() =>
    readFileActivity(csv, 'apple', {
      ...config,
      columns: { date: 'Missing', title: 'Title' },
    })
  );
  assert.throws(() =>
    readFileActivity(csv + 'Alice,2024-06-01,Film,,,true,120', 'apple', config)
  );
  assert.throws(() =>
    readFileActivity('Title,Date\nShow,2024-05-01', 'disney', {})
  );
});
test('native Netflix export identifies one viewer and preserves two separate sessions', () => {
  const output = readFileActivity(
    'Profile Name,Start Time,Duration,Attributes,Title,Supplemental Video Type,Device Type,Bookmark,Latest Bookmark,Country\n' +
      'Alice,2024-06-12 20:33:08,00:06:23,,Film,,X,01:00:00,,PT\n' +
      'Alice,2024-06-12 21:00:00,00:40:00,,Film,,X,01:00:00,,PT',
    'netflix',
    { exportProfile: 'Alice' }
  );
  assert.equal(output.length, 2);
  assert.equal(output[0].playedSeconds, 383);
  assert.notEqual(output[0].sessionId, output[1].sessionId);
  assert.ok(output.every((e) => e.event === 'activity' && !e.positionSeconds));
});
