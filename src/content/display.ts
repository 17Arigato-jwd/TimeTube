import type { Preferences } from '../core/preferences';
export function applyDisplayPreferences(preferences: Preferences): void {
  if (preferences.thumbnailMode === 'normal') document.documentElement.removeAttribute('data-timetube-thumbnails');
  else document.documentElement.setAttribute('data-timetube-thumbnails', preferences.thumbnailMode);
}
