import CachedImage from '@app/components/Common/CachedImage';
import { getTmdbPosterImageUrl } from '@app/utils/imageCache';
import type {
  TrackingId,
  TrackingTitle,
} from '@server/interfaces/api/tracking';
import Link from 'next/link';
import type { ReactNode } from 'react';

// Use the dashboard's poster for this exact title. Movie and TV IDs can overlap.
export default function TrackingEntry({
  entry,
  items,
  children,
}: {
  entry: TrackingId & { title: string };
  items: TrackingTitle[];
  children: ReactNode;
}) {
  const { mediaType, tmdbId, title } = entry;
  const poster = items.find(
    (item) => item.mediaType === mediaType && item.tmdbId === tmdbId
  )?.posterPath;
  return (
    <li className="app-card-sub" data-card-layout="portrait">
      {poster && (
        <span data-card-part="artwork">
          <CachedImage
            type="tmdb"
            src={getTmdbPosterImageUrl(poster, 'w154')}
            alt=""
            fill
            sizes="54px"
          />
        </span>
      )}
      <div data-card-part="content">
        <h3 className="card-title catalog-item-title">
          <Link href={`/${mediaType}/${tmdbId}`} prefetch={false}>
            {title}
          </Link>
        </h3>
        <p className="card-subheading">{children}</p>
      </div>
    </li>
  );
}
