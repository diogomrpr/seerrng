import Button from '@app/components/Common/Button';
import {
  CompactSelect,
  getFilterToggleButtonClass,
} from '@app/components/Discover/FilterPanel/CompactFilterSelect';
import globalMessages from '@app/i18n/globalMessages';
import type { TrackingDashboard } from '@server/interfaces/api/tracking';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import messages from './messages';
import TrackingEntry from './TrackingEntry';

type Period = 'agenda' | 'week' | 'month';

// TMDB air dates are local calendar dates. Keep them date-only across DST and
// browser time zones. The server already resolved "today" in the user's zone.
export function calendarBounds(today: string, period: Period, offset: number) {
  if (period === 'agenda') return { start: today, end: '' };
  const date = new Date(today + 'T00:00:00Z');
  if (period === 'week') {
    date.setUTCDate(
      date.getUTCDate() - ((date.getUTCDay() + 6) % 7) + offset * 7
    );
  } else {
    date.setUTCMonth(date.getUTCMonth() + offset, 1);
  }
  const start = date.toISOString().slice(0, 10);
  if (period === 'week') date.setUTCDate(date.getUTCDate() + 6);
  else date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return { start, end: date.toISOString().slice(0, 10) };
}

export default function PersonalCalendar({
  data: { calendar, items, today, timeZone },
}: {
  data: TrackingDashboard;
}) {
  const intl = useIntl();
  const [period, setPeriod] = useState<Period>('agenda');
  const [offset, setOffset] = useState(0);
  const [provider, setProvider] = useState('');
  const { start, end } = calendarBounds(today, period, offset);
  const subscriptions = items.flatMap((item) =>
    item.providers
      .filter(({ kind }) => kind === 'subscription')
      .map(({ name }) => ({
        name,
        key: `${item.mediaType}-${item.tmdbId}`,
      }))
  );
  const names = [...new Set(subscriptions.map(({ name }) => name))].sort();
  const selected = names.includes(provider) ? provider : '';
  const matches = new Set(
    subscriptions.filter(({ name }) => name === selected).map(({ key }) => key)
  );
  const releases = calendar.filter(
    (entry) =>
      entry.date >= start &&
      (!end || entry.date <= end) &&
      (!selected || matches.has(`${entry.mediaType}-${entry.tmdbId}`))
  );
  const days = new Map<string, typeof releases>();
  for (const release of releases) {
    const day = days.get(release.date);
    if (day) day.push(release);
    else days.set(release.date, [release]);
  }
  const formatDate = (date: string) =>
    intl.formatDate(date, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });

  return (
    <section className="card-stack">
      <h2 className="page-heading">{intl.formatMessage(messages.calendar)}</h2>
      <div className="app-filter-row">
        {(['agenda', 'week', 'month'] as const).map((value) => (
          <button
            type="button"
            className={getFilterToggleButtonClass(value === period)}
            key={value}
            aria-pressed={period === value}
            onClick={() => {
              setPeriod(value);
              setOffset(0);
            }}
          >
            {intl.formatMessage(messages[value])}
          </button>
        ))}
        {names.length > 0 && (
          <CompactSelect
            label={intl.formatMessage(messages.currentProvider)}
            value={selected}
            onChange={setProvider}
            options={[
              { value: '', label: intl.formatMessage(globalMessages.all) },
              ...names.map((name) => ({ value: name, label: name })),
            ]}
          />
        )}
      </div>
      {end && (
        <div className="app-action-row" data-action-placement="leading">
          <Button
            buttonType="success"
            disabled={!offset}
            disabledReason={intl.formatMessage(globalMessages.noPreviousItems)}
            onClick={() => setOffset(offset - 1)}
          >
            {intl.formatMessage(globalMessages.previous)}
          </Button>
          <span className="card-table-value">
            {formatDate(start)} – {formatDate(end)}
          </span>
          <Button
            buttonType="success"
            disabled={!calendar.some((entry) => entry.date > end)}
            disabledReason={intl.formatMessage(globalMessages.noNextItems)}
            onClick={() => setOffset(offset + 1)}
          >
            {intl.formatMessage(globalMessages.next)}
          </Button>
        </div>
      )}
      <p className="card-subheading">
        {timeZone} · {intl.formatMessage(messages.releaseHint)}
      </p>
      {releases.length === 0 && (
        <p className="card-body-text">
          {intl.formatMessage(messages.noReleases)}
        </p>
      )}
      {[...days].map(([date, entries]) => (
        <div key={date} className="card-stack">
          <time className="card-table-heading" dateTime={date}>
            {formatDate(date)}
          </time>
          <ul className="cards-horizontal">
            {entries.map((entry) => (
              <TrackingEntry
                key={[
                  entry.mediaType,
                  entry.tmdbId,
                  entry.kind,
                  entry.season,
                  entry.episode,
                ].join('-')}
                entry={entry}
                items={items}
              >
                {entry.kind === 'episode'
                  ? intl.formatMessage(messages.episode, {
                      season: entry.season,
                      episode: entry.episode,
                    })
                  : intl.formatMessage(messages[entry.kind])}
                {entry.name && ' · ' + entry.name}
              </TrackingEntry>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
