import {
  seasonGroups,
  type EpisodeProps,
} from '@app/components/Tracking/Episodes';
import Season from '@app/components/TvDetails/Season';
import {
  Disclosure,
  DisclosureButton,
  DisclosurePanel,
} from '@headlessui/react';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import type { TvDetails } from '@server/models/Tv';
import type { ReactNode } from 'react';
import { useIntl } from 'react-intl';

export function SeasonDisclosure({
  name,
  count,
  children,
}: {
  name: string;
  count: ReactNode;
  children: ReactNode;
}) {
  return (
    <Disclosure as="section" className="upstream-season">
      <DisclosureButton className="upstream-season-toggle">
        <span>{name}</span>
        <span className="upstream-season-count">{count}</span>
        <ChevronDownIcon aria-hidden="true" />
      </DisclosureButton>
      <DisclosurePanel className="upstream-season-panel">
        {children}
      </DisclosurePanel>
    </Disclosure>
  );
}

/** Upstream's expand-to-read season flow; playback selection stays in its native tool. */
export default function UpstreamSeasons({
  tvId,
  seasons,
  tracking,
}: {
  tvId: number;
  seasons: TvDetails['seasons'];
  tracking?: EpisodeProps;
}) {
  const intl = useIntl();
  const groups =
    tracking && tracking.item.tmdbId === tvId
      ? seasonGroups(tracking, intl)
      : [];
  return (
    <div className="upstream-seasons">
      {seasons
        .filter((season) => season.episodeCount > 0)
        .map((season) => {
          const group = groups.find(
            (row) => row.seasonNumber === season.seasonNumber
          );
          const total = season.episodeCount;
          return (
            <SeasonDisclosure
              key={season.id}
              name={season.name}
              count={
                group ? (
                  <span aria-label={group.description}>
                    {group.watched}/{total}
                  </span>
                ) : (
                  total
                )
              }
            >
              <Season
                tvId={tvId}
                seasonNumber={season.seasonNumber}
                tracking={group}
                episodeCount={total}
                disabled={tracking?.disabled}
              />
            </SeasonDisclosure>
          );
        })}
    </div>
  );
}
