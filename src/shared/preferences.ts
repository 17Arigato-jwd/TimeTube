import { normalizePreferences, PREFERENCES_KEY, type Preferences } from '../core/preferences';
import { webext } from './webext';

export async function updatePreferences(patch: Partial<Preferences>): Promise<Preferences> {
  const result = await webext.runtime.sendMessage<Preferences | { error: string }>({ type: 'UPDATE_PREFERENCES', patch });
  if ('error' in result) throw new Error(result.error);
  return normalizePreferences(result);
}
export function watchPreferences(render: (value: Preferences) => void): () => void {
  let changed = false;
  let alive = true;
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && changes[PREFERENCES_KEY]) {
      changed = true;
      render(normalizePreferences(changes[PREFERENCES_KEY].newValue));
    }
  };
  webext.storage.onChanged.addListener(listener);
  void webext.storage.local.get(PREFERENCES_KEY).then((stored) => {
    if (!changed && alive) render(normalizePreferences(stored[PREFERENCES_KEY]));
  }).catch(() => { if (!changed && alive) render(normalizePreferences(null)); });
  return () => { alive = false; webext.storage.onChanged.removeListener(listener); };
}
export function mountPreferencesControls(root: HTMLElement, prefix = 'tt'): void {
  const section = document.createElement('section');
  section.className = `${prefix}-section`;
  section.innerHTML = `<h2 class="${prefix}-section-label">Display preferences</h2>
    <label class="${prefix}-setting-row"><span>Thumbnails</span><select data-thumbnails class="${prefix}-select">
    <option value="normal">Normal</option><option value="hide">Hide</option><option value="generic">Generic</option></select></label>
    <label class="${prefix}-setting-row"><span>Layout</span><select data-layout class="${prefix}-select"><option value="regular">Regular</option><option value="focused">Focused</option></select></label>
    <button type="button" data-open-preferences class="${prefix}-pill-btn">Customize layout &amp; channels</button>
    <button type="button" data-open-statistics class="${prefix}-pill-btn">Viewing statistics</button>
    <p data-preference-error role="alert" hidden></p>`;
  root.append(section);
  const select = section.querySelector<HTMLSelectElement>('[data-thumbnails]')!;
  const error = section.querySelector<HTMLElement>('[data-preference-error]')!;
  section.querySelector('[data-open-statistics]')!.addEventListener('click', async () => {
    try {
      const result = await webext.runtime.sendMessage<{ error?: string }>({ type: 'OPEN_STATISTICS' });
      if (result?.error) throw new Error(result.error);
    } catch { error.textContent = 'Could not open statistics. Try again.'; error.hidden = false; }
  });
  section.querySelector('[data-open-preferences]')!.addEventListener('click', async () => {
    try {
      const result = await webext.runtime.sendMessage<{ error?: string }>({ type: 'OPEN_PREFERENCES' });
      if (result?.error) throw new Error(result.error);
    } catch { error.textContent = 'Could not open settings. Try again.'; error.hidden = false; }
  });
  const layout = section.querySelector<HTMLSelectElement>('[data-layout]')!;
  const stop = watchPreferences((prefs) => { select.value = prefs.thumbnailMode; layout.value = prefs.focused ? 'focused' : 'regular'; });
  layout.addEventListener('change', async () => {
    layout.disabled = true;
    try { await updatePreferences({ focused: layout.value === 'focused' }); error.hidden = true; }
    catch { error.textContent = 'Could not save layout. Try again.'; error.hidden = false; }
    finally { layout.disabled = false; }
  });
  select.addEventListener('change', async () => {
    select.disabled = true;
    try { await updatePreferences({ thumbnailMode: select.value as Preferences['thumbnailMode'] }); error.hidden = true; }
    catch { error.textContent = 'Could not save display preferences. Try again.'; error.hidden = false; }
    finally { select.disabled = false; }
  });
  window.addEventListener('pagehide', stop, { once: true });
}
