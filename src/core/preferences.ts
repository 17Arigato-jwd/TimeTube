export const PREFERENCES_KEY = 'timeTubePreferences';
export type ThumbnailMode = 'normal' | 'hide' | 'generic';
export interface Preferences {
  version: 1;
  thumbnailMode: ThumbnailMode;
}
export const DEFAULT_PREFERENCES: Preferences = { version: 1, thumbnailMode: 'normal' };
export function normalizePreferences(value: unknown): Preferences {
  const raw = value && typeof value === 'object' ? value as Partial<Preferences> : {};
  return { version: 1, thumbnailMode: ['normal', 'hide', 'generic'].includes(raw.thumbnailMode ?? '') ? raw.thumbnailMode! : 'normal' };
}
export function patchPreferences(current: Preferences, patch: unknown): Preferences {
  if (!patch || typeof patch !== 'object') throw new Error('Invalid preferences');
  const raw = patch as Partial<Preferences>;
  if (raw.thumbnailMode !== undefined && !['normal', 'hide', 'generic'].includes(raw.thumbnailMode)) throw new Error('Invalid thumbnail mode');
  return normalizePreferences({ ...current, ...raw });
}
