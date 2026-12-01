import type { Preferences } from '../core/preferences';
export function applyDisplayPreferences(preferences: Preferences): void {
  const flags = {
    home: preferences.hideHome && window.location.pathname === '/',
    shorts: preferences.hideShorts,
    related: preferences.hideRelated,
    endscreen: preferences.hideEndscreen,
  };
  for (const [name, hidden] of Object.entries(flags)) {
    const attribute = `data-timetube-focus-${name}`;
    if (preferences.focused && hidden) document.documentElement.setAttribute(attribute, 'true');
    else document.documentElement.removeAttribute(attribute);
  }
  if (preferences.thumbnailMode === 'normal') document.documentElement.removeAttribute('data-timetube-thumbnails');
  else document.documentElement.setAttribute('data-timetube-thumbnails', preferences.thumbnailMode);
}
