import { z } from 'zod';
import { parseCsv, readExport } from './exports.mjs';
import { identify, session } from './providers.mjs';

const label = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((t) => !/[\p{Cc}@]|:\/\//u.test(t));
const columns = z
  .object({
    title: label,
    date: label,
    profile: label.optional(),
    mediaType: label.optional(),
    season: label.optional(),
    episode: label.optional(),
    episodeTitle: label.optional(),
    year: label.optional(),
    playedSeconds: label.optional(),
    completed: label.optional(),
  })
  .strict();
const positive = z
  .string()
  .regex(/^[1-9]\d{0,6}$/)
  .transform(Number)
  .pipe(z.number().max(10000));
const mapped = z
  .object({
    title: label,
    date: z.union([z.iso.date(), z.iso.datetime({ offset: true })]),
    mediaType: z.enum(['tv', 'movie']).optional(),
    year: z
      .string()
      .regex(/^\d{4}$/)
      .transform(Number)
      .pipe(z.number().min(1800).max(2200))
      .optional(),
    season: positive.optional(),
    episode: positive.optional(),
    episodeTitle: label.optional(),
    playedSeconds: z
      .string()
      .regex(/^[1-9]\d{0,5}$/)
      .transform(Number)
      .pipe(z.number().max(604800))
      .optional(),
    completed: z.enum(['true', 'false']).optional(),
  })
  .strict()
  .refine((m) =>
    m.season
      ? m.mediaType !== 'movie' && !!(m.episode || m.episodeTitle)
      : !m.episode && !m.episodeTitle && m.mediaType !== 'tv'
  );

function mappedRows(text, config) {
  const keys = columns.safeParse(config.columns);
  if (!keys.success) throw new Error('Review the export column mapping.');
  const fields = Object.entries(keys.data);
  const [header, ...rows] = parseCsv(text);
  if (
    !header ||
    !rows.length ||
    fields.some(
      ([, name]) => header.filter((cell) => cell === name).length !== 1
    ) ||
    new Set(fields.map(([, name]) => name)).size !== fields.length
  )
    throw new Error('Missing or ambiguous export headers.');
  const profile = keys.data.profile;
  if (
    profile
      ? !config.exportProfile
      : config.singleProfile !== true ||
        header.some((h) => /profile|perfil|viewer/i.test(h))
  )
    throw new Error('Confirm the export profile.');
  const positions = fields.map(([name, value]) => [
    name,
    header.indexOf(value),
  ]);
  const result = [];
  for (const row of rows) {
    if (row.length !== header.length) throw new Error('Invalid export row.');
    if (
      profile &&
      row[header.indexOf(profile)].trim().normalize() !==
        config.exportProfile.normalize()
    )
      continue;
    const value = Object.fromEntries(
      positions
        .filter(([name, i]) => name !== 'profile' && row[i].trim())
        .map(([name, i]) => [name, row[i].trim()])
    );
    const parsed = mapped.safeParse(value);
    if (!parsed.success) continue;
    const { date, completed, ...record } = parsed.data;
    const observedAt =
      date.length > 10 ? new Date(date).toISOString() : undefined;
    result.push({
      ...record,
      observedOn: (observedAt ?? date).slice(0, 10),
      observedAt,
      complete: completed === 'true' && !!observedAt,
    });
  }
  return result;
}

// Native parsers output dated evidence only. A source must explicitly report a
// completed play AND a timestamp to create a play via a custom column mapping.
export function readFileActivity(text, provider, config) {
  const rows = config.columns
    ? mappedRows(text, config)
    : readExport(provider, text, config);
  const output = new Map();
  for (const row of rows) {
    const media = identify(row, config.mappings);
    if (
      !media ||
      !row.observedOn ||
      row.observedOn > new Date().toISOString().slice(0, 10)
    )
      continue;
    const sessionId = session(
      provider,
      media,
      row.observedAt ?? row.observedOn
    );
    const base = { provider, sessionId, media };
    const event =
      config.columns && row.complete && row.observedAt
        ? { ...base, event: 'complete', observedAt: row.observedAt }
        : {
            ...base,
            event: 'activity',
            observedOn: row.observedOn,
            observedAt: row.observedAt,
            playedSeconds: row.playedSeconds,
          };
    if (
      output.has(sessionId) &&
      JSON.stringify(output.get(sessionId)) !== JSON.stringify(event)
    )
      throw new Error('Conflicting rows for the same play.');
    output.set(sessionId, event);
  }
  return [...output.values()];
}
