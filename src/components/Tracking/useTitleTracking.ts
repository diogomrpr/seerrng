import useToasts from '@app/hooks/useToasts';
import { useUser } from '@app/hooks/useUser';
import { createBrowserActionId } from '@app/utils/browserActionId';
import type {
  TrackingDetailsResponse,
  TrackingId,
} from '@server/interfaces/api/tracking';
import axios from 'axios';
import { useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { useSWRConfig } from 'swr';
import messages from './messages';
import type { SaveState } from './Playback';

const endpoint = '/api/v1/tracking';

export default function useTitleTracking(
  mediaType: TrackingId['mediaType'],
  tmdbId?: number
) {
  const { user } = useUser();
  const intl = useIntl();
  const { addToast } = useToasts();
  const { mutate: refresh } = useSWRConfig();
  const userId = user?.id;
  const url = userId && tmdbId ? `${endpoint}/${mediaType}/${tmdbId}` : null;
  const { data, error, isValidating, mutate } = useSWR(
    url ? [url, userId] : null,
    async ([path]) => {
      const { data } = await axios.get<TrackingDetailsResponse>(path);
      if (data.item.mediaType !== mediaType || data.item.tmdbId !== tmdbId)
        throw new Error();
      return data;
    },
    {
      revalidateOnMount: true,
      keepPreviousData: false,
      shouldRetryOnError: false,
    }
  );
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const save: SaveState = async (change) => {
    if (!url || !userId || !data || pending.current || error) return;
    pending.current = true;
    setSaving(true);
    try {
      await axios.put(endpoint + '/state', {
        mediaType,
        tmdbId,
        ...change,
        requestId: createBrowserActionId(),
      });
    } catch {
      addToast(intl.formatMessage(messages.saveError), { appearance: 'error' });
    } finally {
      // A lost response can still mean the server committed. Only retry reads.
      try {
        await Promise.all([
          refresh([url, userId]),
          refresh([endpoint, userId], undefined, { revalidate: true }),
        ]);
      } finally {
        pending.current = false;
        setSaving(false);
      }
    }
  };
  return {
    active: !!url,
    data,
    error,
    busy: saving || isValidating,
    disabled: saving || !!error,
    save,
    retry: () => mutate(),
  };
}

export type TitleTracker = ReturnType<typeof useTitleTracking>;
