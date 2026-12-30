import { getRepository } from '@server/datasource';
import {
  StreamingConnection,
  type StreamingConnectionProvider,
} from '@server/entity/StreamingConnection';
import { User } from '@server/entity/User';
import { assertNoSymlinkDirectoryComponents } from '@server/lib/pathSecurity';
import { getUserCredentialVersion } from '@server/lib/userSecurityMutation';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open as openFile } from 'node:fs/promises';
import path from 'node:path';

export interface BrowserState {
  profile: string;
  state: string;
}

const version = 'v1';
const maxArchive = 16 * 1024 * 1024;
const maxProfileBytes = 800;
const nonceBytes = 12;
const tagBytes = 16;
const keyBytes = 32;
const flags = constants.O_NOFOLLOW | constants.O_NONBLOCK;
const creating = new Map<string, Promise<void>>();

// Keep paths, account labels, cryptographic errors and archive data out of
// route errors and job logs, including when a key mount is misconfigured.
export class StreamingVaultError extends Error {
  constructor() {
    super('Streaming connection unavailable.');
  }
}

function requireValid(value: unknown): asserts value {
  if (!value) throw new StreamingVaultError();
}

function decode(text: string, maximum: number): Buffer {
  requireValid(
    typeof text === 'string' &&
      text.length > 0 &&
      text.length <= Math.ceil(maximum / 3) * 4
  );
  const buffer = Buffer.from(text, 'base64');
  requireValid(buffer.length <= maximum && buffer.toString('base64') === text);
  return buffer;
}

async function createKey(file: string) {
  // An absent key on an existing installation must be recovered, not replaced.
  if (await getRepository(StreamingConnection).exists()) return;
  const fd = await openFile(
    file,
    flags | constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
    0o600
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
  if (!fd) return;
  const bytes = randomBytes(keyBytes);
  try {
    await fd.writeFile(bytes);
    await fd.sync();
  } finally {
    bytes.fill(0);
    await fd.close();
  }
  const parent = await openFile(path.dirname(file), 'r');
  try {
    await parent.sync();
  } finally {
    await parent.close();
  }
}

async function key(generate: boolean) {
  const uid = process.getuid?.();
  requireValid(uid !== undefined);
  const custom = process.env.SEERR_STREAMING_KEY_FILE;
  const config =
    process.env.CONFIG_DIRECTORY || path.join(__dirname, '../../../../config');
  const file = custom ?? path.resolve(config, '.streaming/browser.key');
  requireValid(path.isAbsolute(file));
  const dir = path.dirname(file);
  for (const root of ['public', '.next']) {
    // macOS commonly uses a case-insensitive filesystem.
    requireValid(
      !path
        .resolve(file)
        .toLowerCase()
        .startsWith(path.resolve(root).toLowerCase() + path.sep)
    );
  }
  // An explicitly provisioned key is always read-only to this module.
  const mayCreate = generate && !custom;
  assertNoSymlinkDirectoryComponents(dir, { allowMissing: mayCreate });
  if (mayCreate) await mkdir(dir, { recursive: true, mode: 0o700 });
  const parent = await lstat(dir);
  requireValid(
    parent.isDirectory() && !(parent.mode & (custom ? 0o022 : 0o077))
  );
  if (!custom) requireValid(parent.uid === uid);
  if (
    mayCreate &&
    !(await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    }))
  ) {
    if (!creating.has(file)) {
      creating.set(
        file,
        createKey(file).finally(() => creating.delete(file))
      );
    }
  }
  await creating.get(file);
  const fd = await openFile(file, flags | constants.O_RDONLY);
  try {
    const stat = await fd.stat();
    requireValid(
      stat.isFile() &&
        stat.nlink === 1 &&
        stat.uid === uid &&
        !(stat.mode & 0o077) &&
        stat.size === keyBytes
    );
    const bytes = await fd.readFile();
    requireValid(bytes.length === keyBytes);
    return bytes;
  } finally {
    await fd.close();
  }
}

async function context(
  userId: number,
  provider: StreamingConnectionProvider,
  expectedCredentialVersion?: number
) {
  requireValid(
    Number.isSafeInteger(userId) &&
      userId > 0 &&
      (provider === 'prime' || provider === 'hbo')
  );
  const user = await getRepository(User).findOne({
    select: { id: true, passwordChangedAt: true },
    loadEagerRelations: false,
    where: { id: userId },
  });
  requireValid(user);
  const credentialVersion = getUserCredentialVersion(user);
  requireValid(
    expectedCredentialVersion === undefined ||
      expectedCredentialVersion === credentialVersion
  );
  return Buffer.from(
    JSON.stringify([
      'streaming_connection',
      version,
      userId,
      provider,
      credentialVersion,
    ])
  );
}

function validProfile(profile: string) {
  return (
    typeof profile === 'string' &&
    profile.length <= 200 &&
    !!profile.trim() &&
    !/\p{Cc}/u.test(profile) &&
    Buffer.from(profile).toString('utf8') === profile
  );
}

export async function seal(
  userId: number,
  provider: StreamingConnectionProvider,
  value: BrowserState,
  expectedCredentialVersion?: number
): Promise<string> {
  let archive: Buffer | undefined;
  try {
    requireValid(validProfile(value.profile));
    archive = decode(value.state, maxArchive);
    const aad = await context(userId, provider, expectedCredentialVersion);
    const nonce = randomBytes(nonceBytes);
    // UTF-8 label followed by a newline and the opaque binary archive.
    // Control characters are excluded from labels. Avoid double base64
    // encoding a potentially large archive in the database.
    const secret = await key(true);
    try {
      const cipher = createCipheriv('aes-256-gcm', secret, nonce, {
        authTagLength: tagBytes,
      });
      cipher.setAAD(aad);
      const label = cipher.update(value.profile + '\n', 'utf8');
      const encrypted = cipher.update(archive);
      const last = cipher.final();
      return (
        version +
        '.' +
        Buffer.concat([
          nonce,
          cipher.getAuthTag(),
          label,
          encrypted,
          last,
        ]).toString('base64')
      );
    } finally {
      secret.fill(0);
    }
  } catch {
    throw new StreamingVaultError();
  } finally {
    archive?.fill(0);
  }
}

export async function open(
  userId: number,
  provider: StreamingConnectionProvider,
  vault: string
): Promise<BrowserState> {
  try {
    requireValid(vault.startsWith(version + '.'));
    const bytes = decode(
      vault.slice(version.length + 1),
      nonceBytes + tagBytes + maxProfileBytes + 1 + maxArchive
    );
    const start = nonceBytes + tagBytes;
    requireValid(bytes.length > start);
    const aad = await context(userId, provider);
    const secret = await key(false);
    let plain: Buffer | undefined;
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        secret,
        bytes.subarray(0, nonceBytes),
        { authTagLength: tagBytes }
      );
      decipher.setAAD(aad);
      decipher.setAuthTag(bytes.subarray(nonceBytes, start));
      plain = decipher.update(bytes.subarray(start));
      decipher.final();
      const marker = plain.indexOf(10);
      requireValid(marker > 0 && marker <= maxProfileBytes);
      const profile = new TextDecoder('utf-8', {
        fatal: true,
        ignoreBOM: true,
      }).decode(plain.subarray(0, marker));
      const archive = plain.subarray(marker + 1);
      requireValid(
        validProfile(profile) &&
          archive.length > 0 &&
          archive.length <= maxArchive
      );
      return { profile, state: archive.toString('base64') };
    } finally {
      secret.fill(0);
      plain?.fill(0);
    }
  } catch {
    throw new StreamingVaultError();
  }
}
