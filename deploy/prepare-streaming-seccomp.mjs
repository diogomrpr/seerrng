// Build an opt-in Linux ARM64 / x86-64 profile from a pinned Moby baseline.
// Never modify the engine defaults or an existing service's configuration.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const baseline = readFileSync(process.argv[2]);
if (
  createHash('sha256').update(baseline).digest('hex') !==
  '3320527d4568265ac97a077609b1bfd4cfd0d789eeb9239b7e094b1526675406'
) {
  throw new Error(
    'Expected the pinned Moby profile described in docs/streaming-accounts.md'
  );
}

const profile = JSON.parse(baseline);
const allow = (name, args = []) => {
  profile.syscalls.push({
    names: [name],
    action: 'SCMP_ACT_ALLOW',
    includes: { arches: ['amd64', 'arm64'] },
    args,
  });
};
// Permit Chromium to create its own user, network and PID namespaces.
// NEWNS, NEWCGROUP, NEWUTS and NEWIPC remain excluded for clone.
allow('clone', [
  { index: 0, op: 'SCMP_CMP_MASKED_EQ', value: 0x0e020000, valueTwo: 0 },
]);
// The launcher isolates user, network, IPC and UTS. Chromium also unshares USER.
for (const value of [0x5c000000, 0x10000000]) {
  allow('unshare', [{ index: 0, op: 'SCMP_CMP_EQ', value }]);
}
// Needed inside the new namespace only. The container drops all capabilities.
allow('chroot');
process.stdout.write(JSON.stringify(profile, null, 2) + '\n');
