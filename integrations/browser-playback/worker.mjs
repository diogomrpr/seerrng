import { deliver, playback, senderPage } from './bridge.mjs';
import config from './config.mjs';

const store = globalThis.chrome.storage.local;
const ready = store.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
async function client() {
  await ready;
  const { client } = await store.get('client');
  if (
    client?.origin === config.origin &&
    client.sites === config.enabled.join(',')
  )
    return client;
}

// A token replacement invalidates open tabs. Never pass the key into a page.
globalThis.chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    message?.type === 'enabled' &&
    senderPage(sender, config, globalThis.chrome.runtime.id)
  ) {
    client()
      .then((value) => reply(value?.pair ?? null))
      .catch(() => reply(null));
    return true;
  }
  const payload = playback(
    message,
    sender,
    config,
    globalThis.chrome.runtime.id
  );
  if (!payload || !message.pair) return false;
  const readKey = async () => {
    const current = await client();
    if (current?.pair === message.pair) return current.key;
  };
  deliver(config.origin, payload, readKey)
    .then(async (status) => {
      if (status !== 'off' && (await readKey()))
        await store.set({ lastDelivery: status });
    })
    .catch(() => {})
    .finally(() => reply(null));
  return true;
});
