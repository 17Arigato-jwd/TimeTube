import { normalizeChannels, type ChannelEntry } from './channels';
export const PREFERENCES_KEY = 'timeTubePreferences';
export type ThumbnailMode = 'normal' | 'hide' | 'generic';
export interface Preferences {
  version: 1;
  focused: boolean;
  hideHome: boolean;
  hideShorts: boolean;
  hideRelated: boolean;
  hideEndscreen: boolean;
  thumbnailMode: ThumbnailMode;
  allowlistOnly: boolean;
  allowlist: ChannelEntry[];
  blocklist: ChannelEntry[];
}
export const DEFAULT_PREFERENCES: Preferences = { version: 1, focused: false, hideHome: false, hideShorts: true, hideRelated: true, hideEndscreen: true, thumbnailMode: 'normal', allowlistOnly: false, allowlist: [], blocklist: [] };
export function normalizePreferences(value: unknown): Preferences {
  const raw = value && typeof value === 'object' ? value as Partial<Preferences> : {};
  return { version: 1, focused: raw.focused === true, hideHome: raw.hideHome === true, hideShorts: raw.hideShorts !== false, hideRelated: raw.hideRelated !== false, hideEndscreen: raw.hideEndscreen !== false, allowlistOnly: raw.allowlistOnly === true, allowlist: normalizeChannels(raw.allowlist), blocklist: normalizeChannels(raw.blocklist), thumbnailMode: ['normal', 'hide', 'generic'].includes(raw.thumbnailMode ?? '') ? raw.thumbnailMode! : 'normal' };
}
export function patchPreferences(current: Preferences, patch: unknown): Preferences {
  if (!patch || typeof patch !== 'object') throw new Error('Invalid preferences');
  const raw = patch as Partial<Preferences>;
  if (raw.thumbnailMode !== undefined && !['normal', 'hide', 'generic'].includes(raw.thumbnailMode)) throw new Error('Invalid thumbnail mode');
  for (const key of ['focused', 'hideHome', 'hideShorts', 'hideRelated', 'hideEndscreen'] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== 'boolean') throw new Error('Invalid layout setting');
  }
  if (raw.allowlistOnly !== undefined && typeof raw.allowlistOnly !== 'boolean') throw new Error('Invalid allowlist setting');
  for (const key of ['allowlist', 'blocklist'] as const) {
    if (raw[key] !== undefined && (!Array.isArray(raw[key]) || raw[key].length > 200 || normalizeChannels(raw[key]).length !== raw[key].length)) throw new Error('Use valid, unique channels (maximum 200 per list).');
  }
  return normalizePreferences({ ...current, ...raw });
}
