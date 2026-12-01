import { normalizePreferences, patchPreferences, PREFERENCES_KEY } from '../core/preferences';
import { webext } from '../shared/webext';
let queue: Promise<unknown> = Promise.resolve();
export function runPreferencesMessage(message: { type: string; patch?: unknown }): Promise<unknown> {
  const next = queue.then(async () => {
    const stored = await webext.storage.local.get(PREFERENCES_KEY);
    const current = normalizePreferences(stored[PREFERENCES_KEY]);
    if (message.type === 'GET_PREFERENCES') return current;
    const updated = patchPreferences(current, message.patch);
    await webext.storage.local.set({ [PREFERENCES_KEY]: updated });
    return updated;
  });
  queue = next.catch(() => undefined);
  return next;
}
