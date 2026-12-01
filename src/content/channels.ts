import { channelAllowed, channelKey, type ChannelEntry } from '../core/channels';
import type { Preferences } from '../core/preferences';
import { webext } from '../shared/webext';
import { videoCards } from './cards';

export function channelFromCard(card: HTMLElement): ChannelEntry | null {
  const links = [...card.querySelectorAll<HTMLAnchorElement>('a[href*="/channel/"], a[href*="/@"]')];
  const keys = [...new Set(links.map((link) => channelKey(link.getAttribute('href') ?? '')).filter((key): key is string => !!key))];
  if (!keys.length) return null;
  const key = keys.find((value) => value.startsWith('UC')) ?? keys[0]!;
  return { key, aliases: keys, name: links.map((link) => link.textContent?.trim()).find(Boolean)?.slice(0, 100) ?? key };
}
export function applyChannelPreferences(prefs: Preferences): void {
  for (const card of videoCards()) {
    const channel = channelFromCard(card);
    const hidden = !channelAllowed(channel?.aliases ?? [], prefs.allowlist, prefs.blocklist, prefs.allowlistOnly);
    if (hidden) card.setAttribute('data-timetube-channel-hidden', 'true');
    else card.removeAttribute('data-timetube-channel-hidden');
    let controls = card.querySelector<HTMLElement>(':scope > .timetube-channel-actions');
    if (controls && controls.dataset.channel !== channel?.key) { controls.remove(); controls = null; }
    if (!channel || controls || card.closest('a')) continue;
    const details = document.createElement('details');
    details.className = 'timetube-channel-actions';
    details.dataset.channel = channel.key;
    const summary = document.createElement('summary');
    summary.textContent = 'Channel filters';
    summary.setAttribute('aria-label', `Channel filters for ${channel.name}`);
    details.append(summary);
    for (const [list, label] of [['allowlist', 'Allow channel'], ['blocklist', 'Block channel']] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', async (event) => {
        event.preventDefault(); event.stopPropagation(); button.disabled = true;
        try {
          const current = channelFromCard(card);
          if (!current) throw new Error('Channel information unavailable');
          const result = await webext.runtime.sendMessage<{ error?: string }>({ type: 'ADD_CHANNEL', list, channel: current });
          if (result?.error) throw new Error(result.error);
          button.textContent = 'Added';
        } catch { button.textContent = 'Could not save. Retry'; }
        finally { button.disabled = false; }
      });
      details.append(button);
    }
    details.addEventListener('click', (event) => event.stopPropagation());
    card.append(details);
  }
}
