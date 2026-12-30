import Season from '@app/components/TvDetails/Season';
import {
  Disclosure,
  DisclosureButton,
  DisclosurePanel,
} from '@headlessui/react';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import type { TvDetails } from '@server/models/Tv';
import type { ReactNode } from 'react';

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
}: {
  tvId: number;
  seasons: TvDetails['seasons'];
}) {
  return (
    <div className="upstream-seasons">
      {seasons
        .filter((season) => season.episodeCount > 0)
        .map((season) => (
          <SeasonDisclosure
            key={season.id}
            name={season.name}
            count={season.episodeCount}
          >
            <Season tvId={tvId} seasonNumber={season.seasonNumber} />
          </SeasonDisclosure>
        ))}
    </div>
  );
}
