import Button from '@app/components/Common/Button';
import { PageStatus } from '@app/components/Common/LoadingSpinner';
import PageErrorMessage from '@app/components/Common/PageErrorMessage';
import PageTitle from '@app/components/Common/PageTitle';
import { getFilterToggleButtonClass } from '@app/components/Discover/FilterPanel/CompactFilterSelect';
import Slider from '@app/components/Slider';
import useCardTextVisibility from '@app/hooks/useCardTextVisibility';
import useToasts from '@app/hooks/useToasts';
import { useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import { createBrowserActionId } from '@app/utils/browserActionId';
import {
  ArrowPathIcon,
  ClockIcon,
  Cog6ToothIcon,
} from '@heroicons/react/24/outline';
import type {
  TrackingDashboard,
  TrackingTitle,
  TrackingUpdate,
} from '@server/interfaces/api/tracking';
import axios from 'axios';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import messages from './messages';
import PersonalCalendar from './PersonalCalendar';
import TrackingCard, { TrackingDetails } from './TrackingCard';
import TrackingEntry from './TrackingEntry';

const titleKey = ({ mediaType, tmdbId }: TrackingTitle) =>
  mediaType + '-' + tmdbId;
const endpoint = '/api/v1/tracking';
const views = [
  { view: 'overview', label: messages.overview },
  { view: 'watchlist', label: messages.watchlist },
  { view: 'calendar', label: messages.calendar },
  { view: 'history', icon: ClockIcon, label: messages.history },
  { view: 'settings', icon: Cog6ToothIcon, label: globalMessages.settings },
] as const;
type View = (typeof views)[number]['view'];
type Suggestion = TrackingDashboard['fixtures'][number];

export default function Tracking() {
  const { user } = useUser();
  return (
    <Dashboard
      key={user?.id}
      userId={user?.id}
      linked={Boolean(user?.plexId)}
    />
  );
}

function Dashboard({ userId, linked }: { userId?: number; linked: boolean }) {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { visibility } = useCardTextVisibility();
  const [view, setView] = useState<View>('overview');
  const [detail, setDetail] = useState<string>();
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const { data, error, mutate, isValidating } = useSWR<TrackingDashboard>(
    userId ? [endpoint, userId] : null,
    async () => (await axios.get<TrackingDashboard>(endpoint)).data,
    { revalidateOnMount: true, revalidateOnFocus: true }
  );
  const title = intl.formatMessage(messages.title);
  const refresh = {
    onClick: () => mutate(),
    tooltip: intl.formatMessage(messages.retry),
    busy: isValidating || busy,
  };
  const header = (
    <>
      <PageTitle title={title} />
      <div className="page-title-row">
        <h1 className="page-title">{title}</h1>
        <PageStatus active={busy || isValidating || !userId} />
      </div>
      {error && (
        <PageErrorMessage
          title={intl.formatMessage(messages.loadError)}
          retry={refresh}
        />
      )}
      {!error && data?.partial && (
        <PageErrorMessage
          severity="warning"
          title={intl.formatMessage(messages.partial)}
          retry={refresh}
        />
      )}
    </>
  );
  if (!data) return header;

  const preview = data.fixtures.length > 0;
  const canSync = preview || linked;
  const suggestions = data.fixtures.filter(
    (entry) =>
      !data.items.some(
        (item) =>
          item.mediaType === entry.mediaType &&
          item.tmdbId === entry.tmdbId &&
          item.inWatchlist
      )
  );
  const write = async (
    action: () => Promise<unknown>,
    failure = messages.saveError
  ) => {
    if (writing.current || !userId) return;
    writing.current = true;
    setBusy(true);
    try {
      await action();
    } catch {
      addToast(intl.formatMessage(failure), { appearance: 'error' });
    } finally {
      // Refresh even after a lost response. Never replay a mutation on retry.
      try {
        await mutate();
      } finally {
        writing.current = false;
        setBusy(false);
      }
    }
  };
  const sync = () =>
    write(async () => {
      const { data: result } = await axios.post<{
        imported: number;
        skipped: number;
        fixture: boolean;
      }>(endpoint + '/plex');
      addToast(
        intl.formatMessage(
          result.fixture ? messages.sampleResult : messages.syncResult,
          {
            imported: result.imported,
            skipped: result.skipped,
          }
        ),
        { appearance: 'success' }
      );
    }, messages.syncFailed);
  const save = (update: TrackingUpdate) =>
    write(() =>
      axios.put(endpoint + '/state', {
        ...update,
        requestId: createBrowserActionId(),
      })
    );
  const add = ({ mediaType, tmdbId, title }: Suggestion) =>
    write(() => axios.post('/api/v1/watchlist', { mediaType, tmdbId, title }));
  const toggle = (item: TrackingTitle) =>
    item.inWatchlist
      ? write(() =>
          axios.delete(
            `/api/v1/watchlist/${item.tmdbId}?mediaType=${item.mediaType}`
          )
        )
      : add(item);

  const selected =
    detail && data.items.find((item) => titleKey(item) === detail);
  const card = (item: TrackingTitle) => (
    <TrackingCard
      key={titleKey(item)}
      item={item}
      showText={visibility[item.mediaType] === 'always'}
      today={data.today}
      busy={busy}
      onUpdate={save}
      onRefresh={() => void mutate()}
      onOpen={() => setDetail(titleKey(item))}
    />
  );
  const grid = (name: string, items: TrackingTitle[], empty?: string) => {
    if (!items.length && !empty) return null;
    return (
      <section aria-label={name}>
        <div className="slider-header">
          <h2 className="page-heading">{name}</h2>
        </div>
        {items.length > 0 ? (
          <ul className="cards-vertical">
            {items.map((item) => (
              <li key={titleKey(item)}>{card(item)}</li>
            ))}
          </ul>
        ) : (
          <p className="card-subheading">{empty}</p>
        )}
      </section>
    );
  };
  const continuing = data.items.filter((item) => item.continueWatching);
  const continueLabel = intl.formatMessage(messages.continueWatching);
  const formatInstant = (value: string) =>
    intl.formatDate(value, {
      timeZone: data.timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  const myTitles = view === 'overview' || view === 'watchlist';
  return (
    <>
      {header}
      <div className={myTitles ? undefined : 'card-stack'}>
        <nav className="app-filter-row" aria-label={title}>
          {views.map((entry) => {
            const active = view === entry.view;
            const label = intl.formatMessage(entry.label);
            const Icon = 'icon' in entry ? entry.icon : undefined;
            return (
              <button
                key={entry.view}
                type="button"
                className={`${getFilterToggleButtonClass(active)} app-control-shadow-exempt app-filter-segment-focus`}
                title={Icon ? label : undefined}
                aria-label={Icon ? label : undefined}
                aria-pressed={active}
                onClick={() => setView(entry.view)}
              >
                {Icon ? (
                  <Icon className="app-action-icon" aria-hidden="true" />
                ) : (
                  label
                )}
              </button>
            );
          })}
        </nav>
        {selected && detail && (
          <TrackingDetails
            key={detail}
            item={selected}
            today={data.today}
            region={data.region}
            busy={busy}
            onUpdate={save}
            onWatchlistChange={toggle}
            onClose={() => setDetail(undefined)}
          />
        )}
        {data.plexError && (
          <PageErrorMessage title={intl.formatMessage(messages.syncFailed)} />
        )}
        {myTitles && (
          <>
            {view === 'overview' && continuing.length > 0 && (
              <section aria-label={continueLabel}>
                <Slider
                  heading={<h2 className="page-heading">{continueLabel}</h2>}
                  sliderKey="continue-watching"
                  items={continuing.map(card)}
                  isLoading={false}
                />
              </section>
            )}
            {grid(
              intl.formatMessage(messages.watchlist),
              data.items.filter(
                (item) =>
                  item.inWatchlist &&
                  (view === 'watchlist' || !item.continueWatching)
              ),
              view === 'watchlist' || !data.items.length
                ? intl.formatMessage(messages.addHint)
                : undefined
            )}
            {view === 'overview' &&
              grid(
                intl.formatMessage(messages.otherTitles),
                data.items.filter(
                  (item) => !item.inWatchlist && !item.continueWatching
                )
              )}
          </>
        )}
        {view === 'calendar' && <PersonalCalendar data={data} />}
        {view === 'history' && (
          <section className="card-stack">
            <h2 className="page-heading">
              {intl.formatMessage(messages.history)}
            </h2>
            <p className="card-subheading">
              {intl.formatMessage(messages.stats, data.stats)}
            </p>
            {!data.history.length && (
              <p className="card-body-text">
                {intl.formatMessage(messages.noHistory)}
              </p>
            )}
            <ol className="card-list">
              {data.history.map((entry) => (
                <TrackingEntry
                  key={[
                    entry.mediaType,
                    entry.tmdbId,
                    entry.season,
                    entry.episode,
                    entry.occurredAt,
                    entry.source,
                  ].join('-')}
                  entry={entry}
                  items={data.items}
                >
                  {entry.episode &&
                    intl.formatMessage(messages.episode, {
                      season: entry.season,
                      episode: entry.episode,
                    }) + ' · '}
                  <time dateTime={entry.occurredAt}>
                    {entry.source === 'manual'
                      ? intl.formatDate(entry.occurredAt, {
                          timeZone: data.timeZone,
                          dateStyle: 'medium',
                        })
                      : formatInstant(entry.occurredAt)}
                  </time>
                  {' · '}
                  {intl.formatMessage(
                    entry.source === 'manual'
                      ? messages.manualEntry
                      : entry.source === 'fixture'
                        ? messages.fixture
                        : messages.plexEntry
                  )}
                </TrackingEntry>
              ))}
            </ol>
          </section>
        )}
        {view === 'settings' && (
          <form
            className="app-card-main card-layout refreshed-card-surface card-stack"
            onSubmit={(event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              void write(async () => {
                await axios.put(endpoint + '/settings', {
                  timeZone: String(values.get('timeZone')).trim(),
                  ...(!preview &&
                    linked && {
                      plexIntervalHours: Number(values.get('interval')),
                    }),
                });
                addToast(intl.formatMessage(messages.settingsSaved), {
                  appearance: 'success',
                });
              });
            }}
          >
            <h2 className="page-heading">
              {intl.formatMessage(globalMessages.settings)}
            </h2>
            <p className="card-subheading">
              <Link href="/profile/settings">
                {intl.formatMessage(messages.region)} · {data.region}
              </Link>
            </p>

            {canSync && (
              <div className="app-action-row" data-action-placement="leading">
                <Button
                  buttonType="primary"
                  type="button"
                  disabled={busy}
                  onClick={() => void sync()}
                >
                  <ArrowPathIcon aria-hidden="true" />
                  {intl.formatMessage(messages.sync)}
                </Button>
                {preview && (
                  <p className="card-subheading">
                    {intl.formatMessage(messages.demo)}
                  </p>
                )}
              </div>
            )}
            {suggestions.length > 0 && (
              <div className="app-action-row" data-action-placement="leading">
                {suggestions.map((item) => (
                  <Button
                    key={`${item.mediaType}-${item.tmdbId}`}
                    type="button"
                    buttonSize="sm"
                    disabled={busy}
                    onClick={() => void add(item)}
                  >
                    {intl.formatMessage(messages.addTitle, {
                      title: item.title,
                    })}
                  </Button>
                ))}
              </div>
            )}
            {data.plexLastSync && (
              <p className="card-subheading">
                {intl.formatMessage(messages.lastSync, {
                  date: formatInstant(data.plexLastSync),
                })}
              </p>
            )}
            <fieldset
              disabled={busy}
              className="app-action-row"
              data-action-placement="leading"
            >
              <label className="card-table-heading">
                {intl.formatMessage(messages.zone)}
                <input
                  type="text"
                  name="timeZone"
                  required
                  defaultValue={data.timeZone}
                />
              </label>
              {canSync ? (
                <label className="card-table-heading">
                  {intl.formatMessage(messages.schedule)}
                  <select
                    name="interval"
                    disabled={preview}
                    defaultValue={preview ? 0 : data.plexIntervalHours}
                  >
                    <option value="0">
                      {intl.formatMessage(messages.manual)}
                    </option>
                    {[1, 6, 12, 24].map((hours) => (
                      <option key={hours} value={hours}>
                        {intl.formatMessage(messages.hours, { hours })}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <Link href="/profile/settings/linked-accounts">
                  {intl.formatMessage(messages.linkPlex)}
                </Link>
              )}
              <Button type="submit" buttonType="primary">
                {intl.formatMessage(globalMessages.save)}
              </Button>
            </fieldset>
          </form>
        )}
      </div>
    </>
  );
}
