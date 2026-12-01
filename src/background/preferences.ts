import { normalizeChannels } from '../core/channels';
import { normalizePreferences, patchPreferences, PREFERENCES_KEY } from '../core/preferences';
import { webext } from '../shared/webext';
let queue: Promise<unknown> = Promise.resolve();
export function runPreferencesMessage(message: { type: string; patch?: unknown; list?: 'allowlist' | 'blocklist'; channel?: unknown; key?: string }): Promise<unknown> {
  const next = queue.then(async () => {
    if (message.type === 'OPEN_PREFERENCES') {
      await webext.tabs.create({ url: webext.runtime.getURL('popup/preferences.html') });
      return {};
    }
    const stored = await webext.storage.local.get(PREFERENCES_KEY);
    const current = normalizePreferences(stored[PREFERENCES_KEY]);
    if (message.type === 'GET_PREFERENCES') return current;
    let patch = message.patch;
    if (message.type === 'ADD_CHANNEL' || message.type === 'REMOVE_CHANNEL') {
      if (message.list !== 'allowlist' && message.list !== 'blocklist') throw new Error('Invalid channel list');
      const list = current[message.list];
      if (message.type === 'REMOVE_CHANNEL') patch = { [message.list]: list.filter((entry) => entry.key !== message.key) };
      else {
        const channel = normalizeChannels([message.channel])[0];
        if (!channel) throw new Error('Use a YouTube channel URL, channel ID, or @handle.');
        patch = { [message.list]: [...list.filter((entry) => entry.key !== channel.key), channel] };
      }
    }
    const updated = patchPreferences(current, patch);
    await webext.storage.local.set({ [PREFERENCES_KEY]: updated });
    return updated;
  });
  queue = next.catch(() => undefined);
  return next;
}
