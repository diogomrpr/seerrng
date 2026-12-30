import TitleCard from '@app/components/TitleCard';
import type {
  TrackingTitle,
  TrackingUpdate,
} from '@server/interfaces/api/tracking';
import Playback, { WatchedAction, type SaveState } from './Playback';

type CardProps = {
  item: TrackingTitle;
  today: string;
  busy: boolean;
  showText: boolean;
  onUpdate: (update: TrackingUpdate) => void;
  onRefresh: () => void;
};

export default function TrackingCard({
  item,
  today,
  busy,
  onUpdate,
  showText,
  onRefresh,
}: CardProps) {
  const { mediaType, tmdbId, title } = item;
  const save: SaveState = (change) =>
    onUpdate({ mediaType, tmdbId, ...change });
  return (
    <article aria-label={title}>
      <TitleCard
        key={String(item.inWatchlist)}
        id={tmdbId}
        mediaType={mediaType}
        title={title}
        image={item.posterPath}
        showText={showText}
        isAddedToWatchlist={item.inWatchlist}
        mutateParent={onRefresh}
        quickAction={
          <WatchedAction item={item} today={today} save={save} busy={busy} />
        }
      >
        <Playback item={item} />
      </TitleCard>
    </article>
  );
}
