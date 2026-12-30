import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { hosts, validateMapping } from './bridge.mjs';

const [destination, selected, file] = process.argv.slice(2);
const enabled = [...new Set(selected?.split(','))];
if (
  !destination ||
  !enabled.length ||
  enabled.some((p) => !Object.hasOwn(hosts, p))
) {
  throw new Error(
    'Pass the HTTPS server origin, a comma-separated selection from netflix,disney,prime,apple and optionally a mapping file.'
  );
}
const server = URL.parse(destination);
if (
  !server ||
  server.protocol !== 'https:' ||
  ![server.origin, server.origin + '/'].includes(destination) ||
  !/^[a-z0-9.-]+$/.test(server.hostname) ||
  Object.values(hosts).includes(server.hostname)
) {
  throw new Error(
    'Use your dedicated HTTPS SeerrNG origin with no path, parameters or credentials.'
  );
}
const mappings = {};
if (file) {
  const data = JSON.parse(await readFile(file, 'utf8'));
  if (!data || Array.isArray(data) || typeof data !== 'object')
    throw new Error('Expected a URL mapping object.');
  for (const [url, value] of Object.entries(data))
    mappings[url] = validateMapping(url, value, enabled);
}
const manifest = {
  manifest_version: 3,
  name: 'SeerrNG Browser Playback',
  version: '0.1.0',
  minimum_chrome_version: '120',
  permissions: ['storage'],
  host_permissions: ['https://' + server.hostname + '/*'],
  content_scripts: [
    {
      matches: enabled.map((p) => 'https://' + hosts[p] + '/*'),
      js: ['observe.js'],
    },
  ],
  background: { service_worker: 'worker.mjs', type: 'module' },
  options_ui: { page: 'options.html', open_in_tab: false },
  incognito: 'not_allowed',
  content_security_policy: {
    extension_pages:
      "default-src 'none'; script-src 'self'; object-src 'none'; form-action 'none'; connect-src " +
      server.origin,
  },
};
const output = new URL('../../artifacts/browser-playback/', import.meta.url);
await mkdir(output, { recursive: true, mode: 0o700 });
for (const name of [
  'bridge.mjs',
  'observe.js',
  'worker.mjs',
  'options.html',
  'options.mjs',
]) {
  await copyFile(new URL(name, import.meta.url), new URL(name, output));
}
await writeFile(
  new URL('config.mjs', output),
  'export default ' +
    JSON.stringify({ origin: server.origin, enabled, mappings }) +
    ';\n'
);
await writeFile(
  new URL('manifest.json', output),
  JSON.stringify(manifest, null, 2) + '\n'
);
process.stdout.write(
  'Load unpacked extension from ' + fileURLToPath(output) + '\n'
);
