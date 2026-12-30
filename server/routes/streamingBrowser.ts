import { Permission } from '@server/lib/permissions';
import {
  encodeSession,
  inspectProfile,
  loginSession,
} from '@server/lib/tracking/browser/api';
import {
  disconnect,
  exclusive,
  pull,
  schedule,
  status,
} from '@server/lib/tracking/browser/connections';
import {
  begin,
  browserOrigin,
  pairing,
} from '@server/lib/tracking/browser/display';
import { runtimeInstalled } from '@server/lib/tracking/browser/runtime';
import { SourceError } from '@server/lib/tracking/browser/source';
import { SyncInProgress } from '@server/lib/tracking/sync';
import csrfProtection from '@server/middleware/csrfProtection';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';

const router = Router();
const protect = csrfProtection();
const id = z.string().regex(/^[a-f0-9]{32}$/);
const intervalHours = z
  .number()
  .int()
  .refine((n) => [0, 1, 6, 12, 24].includes(n));
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }).strict(),
  z.object({ action: z.literal('cancel'), id }).strict(),
  z.object({ action: z.literal('profile'), id }).strict(),
  z
    .object({
      action: z.literal('save'),
      id,
      series: z
        .array(
          z
            .string()
            .trim()
            .min(1)
            .max(150)
            .refine(
              (name) =>
                !name.includes('://') &&
                !Array.from(name).some((c) => c.charCodeAt(0) < 32)
            )
        )
        .max(10)
        .optional(),
      profile: z.string().min(1).max(200),
      intervalHours,
    })
    .strict(),
  z.object({ action: z.literal('schedule'), intervalHours }).strict(),
  z.object({ action: z.literal('sync') }).strict(),
  z.object({ action: z.literal('disconnect') }).strict(),
]);

router.use((req, res, next) => {
  if (
    !req.user ||
    req.scopedClient ||
    req.session?.userId !== req.user.id ||
    req.header('X-Tracking-User-Id') !== String(req.user.id) ||
    req.header('X-API-Key') !== undefined ||
    req.header('X-API-User') !== undefined
  )
    return res.sendStatus(403);
  const origin = browserOrigin();
  if (
    !origin ||
    !req.user.hasPermission(Permission.ADMIN) ||
    !req.secure ||
    req.header('host') !== new URL(origin).host ||
    (req.method !== 'GET' && req.header('origin') !== origin)
  ) {
    return req.method === 'GET'
      ? res.json({ enabled: false })
      : res.sendStatus(403);
  }
  // Even installations with optional global CSRF require a token here.
  if (typeof req.csrfToken === 'function') return next();
  return protect(req, res, (err) => (err ? res.sendStatus(403) : next()));
});

router.get('/:provider', async (req, res) => {
  const provider = req.params.provider;
  if (provider !== 'prime' && provider !== 'hbo') return res.sendStatus(400);
  res.json({
    enabled: true,
    canAuthenticate: runtimeInstalled(),
    csrf: req.csrfToken(),
    ...(await status(req.user!.id, provider)),
  });
});

router.post(
  '/:provider',
  rateLimit({
    windowMs: 60000,
    limit: 20,
    keyGenerator: (req) => 'browser:' + req.user!.id,
  }),
  async (req, res) => {
    const provider = req.params.provider;
    const parsed = command.safeParse(req.body);
    if (!parsed.success || (provider !== 'prime' && provider !== 'hbo'))
      return res.sendStatus(400);
    const data = parsed.data;
    if (data.action === 'save' && provider !== 'hbo' && data.series)
      return res.sendStatus(400);
    const user = req.user!;
    const valid = async () => {
      const current = await req.revalidateUser?.();
      return (
        !!current &&
        current.id === user.id &&
        current.hasPermission(Permission.ADMIN)
      );
    };
    if (!(await valid())) return res.sendStatus(403);
    try {
      if (data.action === 'start') return res.json(await begin(req, provider));
      if (data.action === 'cancel') {
        await pairing(req, provider, data.id).stop();
        return res.sendStatus(204);
      }
      if (data.action === 'profile') {
        const pair = pairing(req, provider, data.id);
        if (pair.socket?.readyState !== 1) throw SourceError.forCode('signin');
        pair.verified = undefined;
        const identity = await inspectProfile(
          provider,
          await pair.viewer.capture()
        );
        if (pair.socket?.readyState !== 1 || !(await valid()))
          throw SourceError.forCode('signin');
        pair.verified = identity;
        return res.json({ profile: identity.name });
      }
      const result = await exclusive(user.id, provider, async () => {
        if (data.action === 'disconnect') return disconnect(user.id, provider);
        if (data.action === 'schedule')
          return schedule(user.id, provider, data.intervalHours);
        if (data.action === 'sync') return pull(user, provider, { valid });
        const pair = pairing(req, provider, data.id);
        if (pair.socket?.readyState !== 1) throw SourceError.forCode('signin');
        if (!pair.verified || pair.verified.name !== data.profile)
          throw SourceError.forCode('profile');
        const state = encodeSession(
          provider,
          loginSession(provider, await pair.viewer.capture()),
          pair.verified.id,
          data.series
        );
        if (pair.socket?.readyState !== 1 || !(await valid()))
          throw SourceError.forCode('signin');
        await pair.stop();
        return pull(user, provider, {
          valid,
          pairing: {
            profile: data.profile,
            state,
            intervalHours: data.intervalHours,
          },
        });
      });
      res.json(result);
    } catch (error) {
      if (error instanceof SyncInProgress)
        return res.status(409).json({ issue: 'busy' });
      if (error instanceof SourceError)
        return res.status(422).json({ issue: error.reason });
      res.status(503).json({ issue: 'unavailable' });
    }
  }
);
export default router;
