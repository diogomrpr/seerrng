import {
  dashboard,
  playHistory,
  trackingDetails,
  TrackingInputError,
  updateTracking,
} from '@server/lib/tracking/dashboard';
import { TrackingConflict, updateSchema } from '@server/lib/tracking/state';
import {
  setPreferences,
  settingsSchema,
  SyncFailed,
  SyncInProgress,
  syncPlex,
} from '@server/lib/tracking/sync';
import { UserMutationActorUnauthorizedError } from '@server/lib/userSecurityMutation';
import { parsePositiveRouteId } from '@server/utils/routeId';
import { Router, type ErrorRequestHandler } from 'express';
import rateLimit from 'express-rate-limit';

const router = Router();
router.use((req, res, next) => {
  if (!req.user) return res.sendStatus(401);
  res.set('Cache-Control', 'private, no-store');
  next();
});
router.get('/', async (req, res) => {
  res.json(await dashboard(req.user!));
});
router.put('/state', async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) throw new TrackingInputError();
  const changed = await updateTracking(req.user!, parsed.data);
  res.json({ changed });
});
router.put('/settings', async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) throw new TrackingInputError();
  await setPreferences(req.user!.id, parsed.data);
  res.sendStatus(204);
});
router.post(
  '/plex',
  rateLimit({
    windowMs: 60000,
    limit: 6,
    keyGenerator: (req) => `user:${req.user!.id}`,
  }),
  async (req, res) => {
    res.json(await syncPlex(req.user!));
  }
);

// Never forward provider errors or credential-bearing request objects.
const handleError: ErrorRequestHandler = (error, _req, _res, next) => {
  if (error instanceof TrackingInputError)
    return next({ status: 400, message: 'Invalid tracking update.' });
  if (error instanceof UserMutationActorUnauthorizedError)
    return next({
      status: 403,
      message: 'Sign in again before updating tracking.',
    });
  if (error instanceof TrackingConflict || error instanceof SyncInProgress)
    return next({ status: 409, message: 'Conflicting tracking operation.' });
  if (error instanceof SyncFailed)
    return next({
      status: 502,
      message: 'Unable to synchronize Plex playback.',
    });
  return next({
    status: 503,
    message: 'Tracking data is temporarily unavailable.',
  });
};
router.get('/history', async (req, res) => {
  const before =
    req.query.before === undefined ? undefined : Number(req.query.before);
  if (before !== undefined && (!Number.isSafeInteger(before) || before < 1))
    throw new TrackingInputError();
  res.json(await playHistory(req.user!, before));
});
router.get('/:mediaType/:tmdbId', async (req, res) => {
  const { mediaType } = req.params;
  const tmdbId = parsePositiveRouteId(req.params.tmdbId, 1_000_000_000);
  if ((mediaType !== 'movie' && mediaType !== 'tv') || !tmdbId)
    return res
      .status(400)
      .json({ message: 'Missing or invalid media identifier' });
  const details = await trackingDetails(req.user!, { mediaType, tmdbId });
  if (!details) return res.status(404).json({ message: 'Media not found.' });
  res.json(details);
});
router.use(handleError);
export default router;
