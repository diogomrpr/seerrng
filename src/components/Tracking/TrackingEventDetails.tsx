import type { TrackingDashboard } from '@server/interfaces/api/tracking';
import { useIntl, type IntlShape } from 'react-intl';
import messages from './messages';

export type TrackingEvent =
  | TrackingDashboard['history'][number]
  | NonNullable<TrackingDashboard['activity']>[number];

export function trackingEventDate(entry: TrackingEvent) {
  return 'observedOn' in entry
    ? (entry.observedAt ?? entry.observedOn)
    : entry.occurredAt;
}

function sourceLabel(intl: IntlShape, source: string) {
  switch (source) {
    case 'manual':
      return intl.formatMessage(messages.manualEntry);
    case 'fixture':
      return intl.formatMessage(messages.fixture);
    case 'plex':
      return intl.formatMessage(messages.plexEntry);
    case 'netflix':
      return 'Netflix';
    case 'prime':
      return 'Prime Video';
    case 'hbo':
      return 'HBO Max';
    case 'disney':
      return 'Disney+';
    case 'apple':
      return 'Apple TV+';
    default:
      return source;
  }
}

export default function TrackingEventDetails({
  entry,
  timeZone,
}: {
  entry: TrackingEvent;
  timeZone: string;
}) {
  const intl = useIntl();
  const dayOnly = 'observedOn' in entry && !entry.observedAt;
  const date = trackingEventDate(entry);
  return (
    <>
      {entry.episode &&
        intl.formatMessage(messages.episode, {
          season: entry.season,
          episode: entry.episode,
        }) + ' · '}
      <time dateTime={date}>
        {intl.formatDate(date, {
          // A provider calendar day has no local time or UTC offset.
          timeZone: dayOnly ? 'UTC' : timeZone,
          dateStyle: 'medium',
          timeStyle: dayOnly || entry.source === 'manual' ? undefined : 'short',
        })}
      </time>
      {' · '}
      {sourceLabel(intl, entry.source)}
    </>
  );
}
