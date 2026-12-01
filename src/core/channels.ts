export interface ChannelEntry { key: string; name: string; aliases: string[] }
export function channelKey(value: string): string | null {
  let text = value.trim();
  try {
    if (/^https?:/i.test(text)) {
      const url = new URL(text);
      if (!['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) return null;
      text = url.pathname;
    }
    text = decodeURIComponent(text).split(/[?#]/)[0]!.replace(/^\//, '').replace(/\/$/, '');
  } catch { return null; }
  if (text.startsWith('channel/')) text = text.slice(8).split('/')[0]!;
  else if (text.startsWith('@')) text = text.split('/')[0]!;
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(text)) return text;
  if (/^@[\p{L}\p{N}_.-]{1,100}$/u.test(text)) return text.toLocaleLowerCase('en-US');
  return null;
}
export function normalizeChannels(value: unknown): ChannelEntry[] {
  if (!Array.isArray(value)) return [];
  const entries = new Map<string, ChannelEntry>();
  for (const item of value.slice(0, 200)) {
    if (!item || typeof item !== 'object' || typeof item.key !== 'string') continue;
    const key = channelKey(item.key);
    if (!key) continue;
    const aliases = Array.isArray(item.aliases) ? item.aliases.filter((a: unknown): a is string => typeof a === 'string').map(channelKey).filter((a: string | null): a is string => !!a) : [];
    entries.set(key, { key, name: typeof item.name === 'string' ? item.name.slice(0, 100) : key, aliases: [...new Set([key, ...aliases])].slice(0, 5) });
  }
  return [...entries.values()];
}
export function channelAllowed(keys: string[], allowlist: ChannelEntry[], blocklist: ChannelEntry[], onlyAllowed: boolean): boolean {
  if (!keys.length) return true;
  const matches = (entry: ChannelEntry) => keys.some((key) => entry.key === key || entry.aliases.includes(key));
  if (blocklist.some(matches)) return false;
  return !onlyAllowed || allowlist.some(matches);
}
