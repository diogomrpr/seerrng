export type TrackingStatus =
  'planned' | 'watching' | 'watched' | 'paused' | 'dropped';

export interface TrackingId {
  mediaType: 'movie' | 'tv';
  tmdbId: number;
}

export interface TrackingUpdate extends TrackingId {
  season?: number;
  episode?: number;
  status?: TrackingStatus;
  positionSeconds?: number;
  durationSeconds?: number;
  occurredAt?: string;
  rewatch?: boolean;
  requestId?: string;
  favourite?: boolean;
  rating?: number | null;
}

export interface TrackingEpisode {
  season: number;
  episode: number;
  name: string;
  airDate?: string;
  watched: boolean;
  progressPercent?: number;
  positionSeconds: number;
  durationSeconds: number;
}

export interface TrackingTitle extends TrackingId {
  title: string;
  posterPath?: string;
  status: TrackingStatus;
  positionSeconds: number;
  durationSeconds: number;
  episodes: TrackingEpisode[];
  nextEpisode?: TrackingEpisode;
  resumeEpisode?: TrackingEpisode;
  progressPercent?: number;
  continueWatching: boolean;
  providers: {
    name: string;
    kind: 'subscription' | 'rent' | 'buy';
    subscribed: boolean;
  }[];
  link?: string;
  availabilityKnown: boolean;
  favourite: boolean;
  rating?: number;
  inWatchlist: boolean;
}

export interface TrackingRelease extends TrackingId {
  date: string;
  title: string;
  kind: 'episode' | 'theatrical' | 'digital';
  season?: number;
  episode?: number;
  name?: string;
}

export interface TrackingDashboard {
  items: TrackingTitle[];
  calendar: TrackingRelease[];
  region: string;
  timeZone: string;
  today: string;
  partial: boolean;
  plexIntervalHours: number;
  plexLastSync?: string;
  plexError?: string;
  fixtures: (TrackingId & { title: string })[];
  stats: { movies: number; episodes: number; plays: number };
  activity?: (TrackingId & {
    title: string;
    season?: number;
    episode?: number;
    observedOn: string;
    observedAt?: string;
    playedSeconds?: number;
    source: string;
  })[];
  history: (TrackingId & {
    title: string;
    season?: number;
    episode?: number;
    occurredAt: string;
    source: string;
  })[];
}

export interface TrackingDetailsResponse {
  item: TrackingTitle;
  today: string;
  timeZone: string;
  region: string;
  partial: boolean;
  history: TrackingDashboard['history'];
  plays: number;
}
