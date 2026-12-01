import type { Preferences } from '../core/preferences';
import { channelKey } from '../core/channels';
import { watchPreferences, updatePreferences } from '../shared/preferences';
import { webext } from '../shared/webext';
const status = document.querySelector<HTMLElement>('#settings-status')!;
const only = document.querySelector<HTMLInputElement>('#allowlist-only')!;
async function send(message: unknown): Promise<void> {
  const result = await webext.runtime.sendMessage<{ error?: string }>(message);
  if (result?.error) throw new Error(result.error);
}
watchPreferences((prefs) => {
  only.checked = prefs.allowlistOnly;
  document.querySelectorAll<HTMLInputElement>('[data-focus]').forEach((input) => { input.checked = Boolean(prefs[input.dataset.focus as keyof Preferences]); });
  for (const list of ['allowlist', 'blocklist'] as const) {
    const root = document.getElementById(list)!;
    root.replaceChildren();
    if (!prefs[list].length) root.textContent = 'No channels added.';
    for (const channel of prefs[list]) {
      const item = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${channel.name} (${channel.key})`;
      const remove = document.createElement('button');
      remove.type = 'button'; remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${channel.name} from ${list}`);
      remove.addEventListener('click', async () => {
        remove.disabled = true;
        try { await send({ type: 'REMOVE_CHANNEL', list, key: channel.key }); status.textContent = 'Channel removed.'; }
        catch { status.textContent = 'Could not remove channel. Try again.'; remove.disabled = false; }
      });
      item.append(label, remove); root.append(item);
    }
  }
});
only.addEventListener('change', async () => {
  only.disabled = true;
  try { await updatePreferences({ allowlistOnly: only.checked }); status.textContent = 'Saved.'; }
  catch { status.textContent = 'Could not save. Try again.'; only.checked = !only.checked; }
  finally { only.disabled = false; }
});
document.getElementById('channel-form')!.addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = document.querySelector<HTMLInputElement>('#channel-input')!;
  const key = channelKey(input.value);
  if (!key) { status.textContent = 'Enter a YouTube /channel/ URL, channel ID, or @handle.'; return; }
  const button = document.querySelector<HTMLButtonElement>('#channel-form button')!;
  button.disabled = true;
  try {
    await send({ type: 'ADD_CHANNEL', list: (document.getElementById('channel-list') as HTMLSelectElement).value, channel: { key, name: key, aliases: [key] } });
    input.value = ''; status.textContent = 'Channel added.';
  } catch { status.textContent = 'Could not add channel. Check the 200-channel limit and retry.'; }
  finally { button.disabled = false; }
});

for (const input of document.querySelectorAll<HTMLInputElement>('[data-focus]')) {
  input.addEventListener('change', async () => {
    input.disabled = true;
    const message = document.getElementById('layout-status')!;
    try { await updatePreferences({ [input.dataset.focus!]: input.checked }); message.textContent = 'Layout saved.'; }
    catch { input.checked = !input.checked; message.textContent = 'Could not save layout. Try again.'; }
    finally { input.disabled = false; }
  });
}
