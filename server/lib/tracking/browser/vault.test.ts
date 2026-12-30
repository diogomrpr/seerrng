import { getRepository } from '@server/datasource';
import { StreamingConnection } from '@server/entity/StreamingConnection';
import { User } from '@server/entity/User';
import { setupTestDb } from '@server/test/db';
import { randomBytes } from 'node:crypto';
import {
  chmod,
  link,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { open, seal, StreamingVaultError } from './vault';

setupTestDb();

const fake = {
  profile: 'Sessão de teste',
  state: Buffer.from('synthetic archive').toString('base64'),
};
let directory: string;
let keyFile: string;
beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'streaming-vault-')));
  keyFile = join(directory, '.streaming', 'browser.key');
  vi.stubEnv('CONFIG_DIRECTORY', directory);
  vi.stubEnv('SEERR_STREAMING_KEY_FILE', undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { force: true, recursive: true });
});

it('uses one private key on concurrent first use and unique ciphertext per seal', async () => {
  const sealed = await Promise.all(
    Array.from({ length: 8 }, () => seal(2, 'prime', fake, 0))
  );
  expect(new Set(sealed).size).toBe(sealed.length);
  expect((await stat(keyFile)).mode & 0o777).toBe(0o600);
  expect((await stat(join(directory, '.streaming'))).mode & 0o777).toBe(0o700);
  expect((await stat(keyFile)).size).toBe(32);
  for (const blob of sealed) {
    expect(blob).not.toContain(fake.profile);
    expect(blob).not.toContain(fake.state);
    expect(await open(2, 'prime', blob)).toEqual(fake);
  }
});

it('binds ciphertext to the viewer, service, and password version without depending on Plex or browser session tokens', async () => {
  const sealed = await seal(2, 'prime', fake, 0);
  await expect(open(1, 'prime', sealed)).rejects.toThrow(StreamingVaultError);
  await expect(open(2, 'hbo', sealed)).rejects.toThrow(StreamingVaultError);
  await getRepository(User).update(2, { plexToken: 'fixture-renewal' });
  expect(await open(2, 'prime', sealed)).toEqual(fake);
  const changed = new Date('2026-03-06T09:10:11.123Z');
  await getRepository(User).update(2, { passwordChangedAt: changed });
  await expect(open(2, 'prime', sealed)).rejects.toThrow(StreamingVaultError);
  await expect(seal(2, 'prime', fake, 0)).rejects.toThrow(StreamingVaultError);
  const replacement = await seal(2, 'prime', fake, changed.getTime());
  expect(await open(2, 'prime', replacement)).toEqual(fake);
  await getRepository(User).delete(2);
  await expect(open(2, 'prime', replacement)).rejects.toThrow(
    StreamingVaultError
  );
  await expect(seal(2, 'prime', fake)).rejects.toThrow(StreamingVaultError);
});

it('never selects state by default and refuses to replace a lost key for existing connections', async () => {
  const repo = getRepository(StreamingConnection);
  const vault = await seal(2, 'hbo', fake);
  const where = { userId: 2, provider: 'hbo' } as const;
  await repo.insert({ ...where, vault });
  const row = await repo.findOneByOrFail(where);
  expect(row.vault).toBeUndefined();
  expect(JSON.stringify(row)).not.toContain(vault);
  const selected = await repo
    .createQueryBuilder('connection')
    .addSelect('connection.vault')
    .where(where)
    .getOneOrFail();
  expect(await open(2, 'hbo', selected.vault)).toEqual(fake);
  await rm(keyFile);
  await expect(open(2, 'hbo', selected.vault)).rejects.toThrow(
    StreamingVaultError
  );
  await expect(seal(1, 'prime', fake)).rejects.toThrow(StreamingVaultError);
  await expect(stat(keyFile)).rejects.toMatchObject({ code: 'ENOENT' });
  await getRepository(User).delete(2);
  expect(await repo.count()).toBe(0);
});

it('rejects tampered payloads and malformed inputs with no account details in errors', async () => {
  const vault = await seal(2, 'hbo', fake);
  const [version, body] = vault.split('.');
  for (const offset of [0, 12, 30]) {
    const altered = Buffer.from(body, 'base64');
    altered[offset] ^= 1;
    await expect(
      open(2, 'hbo', version + '.' + altered.toString('base64'))
    ).rejects.toThrow(StreamingVaultError);
  }
  for (const invalid of ['v2.' + body, vault + '!', fake.profile, 'v1.AA==']) {
    await expect(open(2, 'hbo', invalid)).rejects.toThrow(
      /^Streaming connection unavailable\.$/
    );
  }
  for (const invalid of [
    { profile: '  ' },
    { profile: 'x\ny' },
    { state: 'not base64' },
    { state: '' },
  ])
    await expect(seal(2, 'hbo', { ...fake, ...invalid })).rejects.toThrow(
      StreamingVaultError
    );
});

it('accepts a 16 MiB decoded archive and rejects a single extra byte', async () => {
  const data = Buffer.alloc(16 * 1024 * 1024 + 1, 42);
  const sample = { ...fake, state: data.subarray(0, -1).toString('base64') };
  const sealed = await seal(2, 'prime', sample);
  const result = await open(2, 'prime', sealed);
  expect(result.state === sample.state).toBe(true);
  await expect(
    seal(2, 'prime', { ...fake, state: data.toString('base64') })
  ).rejects.toThrow(StreamingVaultError);
});

it('requires a pre-provisioned private regular file for custom paths, with no symlinks or extra links', async () => {
  const file = join(directory, 'private.key');
  vi.stubEnv('SEERR_STREAMING_KEY_FILE', file);
  await expect(seal(1, 'prime', fake)).rejects.toThrow(StreamingVaultError);
  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
  await writeFile(file, randomBytes(31), { mode: 0o600 });
  await expect(seal(1, 'prime', fake)).rejects.toThrow(StreamingVaultError);
  const key = randomBytes(32);
  await writeFile(file, key);
  const vault = await seal(1, 'prime', fake);
  expect(await open(1, 'prime', vault)).toEqual(fake);
  expect((await readFile(file)).equals(key)).toBe(true);
  await chmod(file, 0o644);
  await expect(open(1, 'prime', vault)).rejects.toThrow(StreamingVaultError);
  await chmod(file, 0o600);
  const alias = join(directory, 'link');
  await symlink(file, alias);
  vi.stubEnv('SEERR_STREAMING_KEY_FILE', alias);
  await expect(seal(1, 'prime', fake)).rejects.toThrow(StreamingVaultError);
  vi.stubEnv('SEERR_STREAMING_KEY_FILE', file);
  await link(file, join(directory, 'extra'));
  await expect(open(1, 'prime', vault)).rejects.toThrow(StreamingVaultError);
});
