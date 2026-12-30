import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import SelectionCircle, {
  SelectionCircleIndicator,
} from '@app/components/Common/SelectionCircle';
import ThreeItemScroll from '@app/components/Common/ThreeItemScroll';
import Tooltip from '@app/components/Common/Tooltip';
import {
  EpisodeControl,
  EpisodeHeadings,
  formatTreeNumber,
  SeasonTreeView,
} from '@app/components/MediaDetails/SeasonEpisodeTree';
import { SeasonDisclosure } from '@app/components/MediaDetails/UpstreamSeasons';
import {
  SeasonEpisode,
  useSeasonDetails,
} from '@app/components/TvDetails/Season';
import useUpstreamTheme from '@app/hooks/useUpstreamTheme';
import { ArrowPathIcon, CheckIcon } from '@heroicons/react/24/outline';
import type {
  TrackingEpisode,
  TrackingTitle,
} from '@server/interfaces/api/tracking';
import { useIntl } from 'react-intl';
import messages from './messages';
import { timestamp, type SaveState } from './Playback';

type EpisodeProps = {
  item: TrackingTitle;
  today: string;
  save: SaveState;
};

function seasonGroups(
  { item, today, save }: EpisodeProps,
  intl: ReturnType<typeof useIntl>
) {
  const groups = new Map<number, TrackingEpisode[]>();
  for (const row of item.episodes) {
    const group = groups.get(row.season);
    if (group) group.push(row);
    else groups.set(row.season, [row]);
  }
  return Array.from(groups, ([season, rows]) => {
    const watched = rows.filter((row) => row.watched).length;
    const name = intl.formatMessage(messages.season, { season });
    const episodes = rows.map((row) => {
      const { episode, watched, airDate, positionSeconds } = row;
      const coordinate = { season, episode };
      const label = `${item.title} · ${intl.formatMessage(messages.episode, coordinate)}`;
      const action = intl.formatMessage(
        watched ? messages.markUnwatched : messages.markWatched
      );
      const aired = !!airDate && airDate <= today;
      return {
        ...row,
        aired,
        action,
        toggleLabel: `${action} · ${label}`,
        rewatchLabel: `${intl.formatMessage(messages.rewatch)} · ${label}`,
        resume:
          !watched && positionSeconds > 0
            ? intl.formatMessage(messages.resume, {
                position: timestamp(positionSeconds),
              })
            : undefined,
        toggle: () =>
          save({ ...coordinate, status: watched ? 'planned' : 'watched' }),
        rewatch: () =>
          save({ ...coordinate, status: 'watched', rewatch: true }),
      };
    });
    return {
      seasonNumber: season,
      name,
      episodes,
      watched,
      description: intl.formatMessage(messages.watchedCount, {
        watched,
        total: rows.length,
      }),
      markLabel: `${intl.formatMessage(messages.markSeason)} · ${name}`,
      mark:
        watched < rows.length &&
        episodes.every((row, i) => row.aired && row.episode === i + 1)
          ? () => save({ season, status: 'watched' })
          : undefined,
    };
  });
}

type Season = ReturnType<typeof seasonGroups>[number];

function SeasonPanel({ tvId, group }: { tvId: number; group: Season }) {
  const intl = useIntl();
  const { data } = useSeasonDetails(tvId, group.seasonNumber);
  // Only enrich the tracking inventory with matching artwork and descriptions.
  // The tracking snapshot still owns membership, air dates and watched state.
  const details = new Map(
    (Array.isArray(data?.episodes) ? data.episodes : [])
      .filter((e) => e.showId === tvId && e.seasonNumber === group.seasonNumber)
      .map((e) => [e.episodeNumber, e])
  );
  return (
    <div className="upstream-season-episodes card-stack">
      {group.mark && (
        <div
          className="app-action-row card-spacing-before"
          data-action-placement="leading"
        >
          <Button
            buttonSize="sm"
            buttonType="success"
            aria-label={group.markLabel}
            onClick={group.mark}
          >
            <CheckIcon aria-hidden="true" />
            {intl.formatMessage(messages.markSeason)}
          </Button>
        </div>
      )}
      <ThreeItemScroll label={group.name}>
        {group.episodes.map((row) => {
          const detail = details.get(row.episode);
          return (
            <SeasonEpisode
              key={row.episode}
              episode={{
                episodeNumber: row.episode,
                name: row.name,
                airDate: row.airDate,
                overview: detail?.overview,
                stillPath: detail?.stillPath,
              }}
            >
              {(row.aired || row.resume || row.watched) && (
                <div
                  className="app-action-row card-spacing-before"
                  data-action-placement="leading"
                >
                  {row.watched && (
                    <Badge badgeType="success">
                      {intl.formatMessage(messages.watched)}
                    </Badge>
                  )}
                  {row.resume && (
                    <Badge badgeType="primary">{row.resume}</Badge>
                  )}
                  {row.aired && (
                    <Button
                      buttonType={row.watched ? 'default' : 'success'}
                      buttonSize="sm"
                      aria-label={row.toggleLabel}
                      onClick={row.toggle}
                    >
                      {row.action}
                    </Button>
                  )}
                  {row.watched && row.aired && (
                    <Button
                      buttonSize="sm"
                      aria-label={row.rewatchLabel}
                      onClick={row.rewatch}
                    >
                      {intl.formatMessage(messages.rewatch)}
                    </Button>
                  )}
                </div>
              )}
            </SeasonEpisode>
          );
        })}
      </ThreeItemScroll>
    </div>
  );
}

export default function Episodes(props: EpisodeProps) {
  const intl = useIntl();
  const upstream = useUpstreamTheme();
  const groups = seasonGroups(props, intl);
  if (upstream) {
    return (
      <div className="upstream-seasons">
        {groups.map((group) => (
          <SeasonDisclosure
            key={group.seasonNumber}
            name={group.name}
            count={
              <span aria-label={group.description}>
                {group.watched}/{group.episodes.length}
              </span>
            }
          >
            <SeasonPanel tvId={props.item.tmdbId} group={group} />
          </SeasonDisclosure>
        ))}
      </div>
    );
  }
  return (
    <div className="card-list" data-list-width="remaining" data-selection-tree>
      <SeasonTreeView
        layout={1}
        compact
        seasons={groups.map((group) => ({
          ...group,
          name: intl.formatMessage(messages.season, {
            season: formatTreeNumber(group.seasonNumber),
          }),
        }))}
        summary={
          <span className="card-table-heading">
            {intl.formatMessage(messages.episodes)}
          </span>
        }
        columnHeadings={() => (
          <>
            <span aria-hidden="true" />
            <EpisodeHeadings />
            <span aria-hidden="true" />
            <Tooltip content={intl.formatMessage(messages.rewatch)}>
              <span
                className="watched-status-cell"
                aria-label={intl.formatMessage(messages.rewatch)}
              >
                <ArrowPathIcon className="card-table-icon" aria-hidden="true" />
              </span>
            </Tooltip>
          </>
        )}
        seasonState={(group) => ({
          count: group.watched,
          countDescription: group.description,
          episodeCount: group.episodes.length,
          selection: (
            <span data-tree-part="selection">
              {group.mark ? (
                <Tooltip content={group.markLabel}>
                  <SelectionCircle
                    selected={false}
                    partial={group.watched > 0}
                    label={group.markLabel}
                    onClick={group.mark}
                  />
                </Tooltip>
              ) : (
                <SelectionCircleIndicator
                  selected={group.watched === group.episodes.length}
                  partial={
                    group.watched > 0 && group.watched < group.episodes.length
                  }
                  disabled={group.watched === 0}
                />
              )}
            </span>
          ),
        })}
        renderEpisodes={(group, expanded) =>
          expanded &&
          group.episodes.map((row) => (
            <li
              key={row.episode}
              className="card-table episode-focus-row"
              data-tree-part="episode"
              data-selected={row.watched}
              data-active={row.watched}
            >
              <EpisodeControl
                episode={{
                  episodeNumber: row.episode,
                  name: row.name,
                  releaseDate: row.airDate,
                  selectable: row.aired,
                }}
                label={row.aired ? row.toggleLabel : row.name}
                tooltip={row.aired ? row.toggleLabel : row.name}
                selected={row.watched}
                disabled={!row.aired}
                onClick={row.toggle}
              />
              <span aria-hidden="true" />
              <span className="watched-status-cell" data-tree-part="watched">
                {row.watched && row.aired && (
                  <Button
                    buttonSize="sm"
                    iconOnly
                    aria-label={row.rewatchLabel}
                    title={row.rewatchLabel}
                    onClick={row.rewatch}
                  >
                    <ArrowPathIcon aria-hidden="true" />
                  </Button>
                )}
                {row.resume && (
                  <span title={row.resume} aria-label={row.resume}>
                    {timestamp(row.positionSeconds)}
                  </span>
                )}
              </span>
            </li>
          ))
        }
      />
    </div>
  );
}
