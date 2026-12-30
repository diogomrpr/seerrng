export type Provider = 'prime' | 'hbo';
export const urls: Record<Provider, string> = {
  prime: 'https://www.primevideo.com/settings/watch-history',
  hbo: 'https://play.hbomax.com/home',
};

export class SourceError extends Error {
  // Issue codes are stable API values. Only the UI translates them.
  static forCode(code: SourceError['reason']) {
    return new SourceError(code);
  }

  constructor(readonly reason: 'profile' | 'signin' | 'unavailable') {
    super(reason);
  }
}

export interface ApiClient {
  get(url: string, headers?: Record<string, string>): Promise<unknown>;
}
export type Identity = { id: string; name: string };
export type Observation = {
  media: {
    mediaType: 'movie' | 'tv';
    title: string;
    season?: number;
    episode?: number;
    year?: number;
    tmdbId?: number;
  };
  observedAt?: string;
  progressPercent?: number;
  completed?: boolean;
};
