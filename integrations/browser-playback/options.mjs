import { hosts, validKey } from './bridge.mjs';
import config from './config.mjs';

const { origin, enabled } = config;
const sites = enabled.join(',');
const store = globalThis.chrome.storage.local;
const field = document.getElementById('key');
const save = document.getElementById('save');
const clear = document.getElementById('clear');
const status = document.getElementById('status');
document.getElementById('target').textContent =
  'Send titles and playback progress from ' +
  enabled.map((p) => hosts[p]).join(', ') +
  ' to ' +
  origin +
  '.';
await store.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
async function refresh() {
  const { client, lastDelivery } = await store.get(['client', 'lastDelivery']);
  clear.disabled = !client;
  save.disabled = false;
  status.textContent =
    client?.origin === origin && client.sites === sites
      ? lastDelivery
        ? 'Enabled. Last delivery status was ' + lastDelivery + '.'
        : 'Enabled. Reload existing streaming tabs to start.'
      : 'Disconnected.';
}
save.onclick = async () => {
  const key = field.value.trim();
  field.value = '';
  if (!validKey(key)) {
    status.textContent = 'Enter a scoped SeerrNG client token.';
    return;
  }
  await store.remove('lastDelivery');
  await store.set({
    client: { key, origin, sites, pair: crypto.randomUUID() },
  });
  await refresh();
};
clear.onclick = async () => {
  field.value = '';
  await store.remove(['client', 'lastDelivery']);
  await refresh();
};
await refresh();
