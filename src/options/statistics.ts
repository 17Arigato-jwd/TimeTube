import { CONTENT_KINDS, type ContentKind, type UsageRow } from '../core/tracker';
import { webext } from '../shared/webext';
const labels: Record<ContentKind, string> = { video: 'Videos', short: 'Shorts', livestream: 'Livestreams', post: 'Posts', game: 'Games' };
const status = document.getElementById('statistics-status')!;
const period = document.getElementById('period') as HTMLSelectElement;
const enabled = document.getElementById('tracking-enabled') as HTMLInputElement;
const dialog = document.getElementById('clear-dialog') as HTMLDialogElement;
let items: UsageRow[] = [];
let selected: ContentKind | null = null;
let shown = 100;
let generation = 0;
function duration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}
function render(): void {
  const total = items.reduce((sum, item) => sum + item.ms, 0);
  document.getElementById('total')!.textContent = duration(total);
  const categories = document.getElementById('categories')!;
  categories.replaceChildren();
  for (const kind of CONTENT_KINDS) {
    const value = items.filter((item) => item.kind === kind).reduce((sum, item) => sum + item.ms, 0);
    if (!value) continue;
    const button = document.createElement('button');
    button.className = 'category';
    const label = document.createElement('span');
    label.textContent = `${labels[kind]} · ${duration(value)} · ${Math.round(value / total * 100)}%`;
    const progress = document.createElement('progress');
    progress.max = total; progress.value = value; progress.setAttribute('aria-label', `${labels[kind]} share of viewing time`);
    button.append(label, progress);
    button.addEventListener('click', () => { selected = kind; shown = 100; render(); document.getElementById('item-heading')!.scrollIntoView({ block: 'nearest' }); });
    categories.append(button);
  }
  document.getElementById('item-section')!.hidden = !selected;
  const list = document.getElementById('items')!;
  list.replaceChildren();
  if (!selected) return;
  document.getElementById('item-heading')!.textContent = labels[selected];
  const filtered = items.filter((item) => item.kind === selected);
  const categoryTotal = filtered.reduce((sum, value) => sum + value.ms, 0);
  for (const item of filtered.slice(0, shown)) {
    const li = document.createElement('li');
    const link = document.createElement('a');
    const path = item.kind === 'short' ? `/shorts/${item.id}` : item.kind === 'post' ? `/post/${item.id}` : item.kind === 'game' ? `/playables/${item.id}` : `/watch?v=${item.id}`;
    link.href = `https://www.youtube.com${path}`; link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.textContent = item.title || item.id;
    const time = document.createElement('span');
    time.textContent = `${duration(item.ms)} · ${Math.round(item.ms / categoryTotal * 100)}% of ${labels[selected].toLowerCase()}`;
    li.append(link, time); list.append(li);
  }
  document.getElementById('more')!.hidden = filtered.length <= shown;
}
async function send<T>(message: unknown): Promise<T> {
  const response = await webext.runtime.sendMessage<T | { error: string }>(message);
  if (response && typeof response === 'object' && 'error' in response) throw new Error(String(response.error));
  return response as T;
}
async function refresh(): Promise<void> {
  const current = ++generation;
  try {
    const data = await send<{ enabled: boolean; items: UsageRow[] }>({ type: 'GET_STATISTICS', period: period.value });
    if (current !== generation) return;
    items = data.items; enabled.checked = data.enabled; render();
    status.textContent = items.length ? `Updated ${new Date().toLocaleTimeString()}.` : 'No activity recorded in this period yet.';
  } catch { if (current === generation) status.textContent = 'History storage is unavailable. Your statistics could not be loaded. Try Refresh; check browser storage if this continues.'; }
}
document.getElementById('refresh')!.addEventListener('click', () => void refresh());
period.addEventListener('change', () => { shown = 100; void refresh(); });
enabled.addEventListener('change', async () => {
  enabled.disabled = true;
  try { await send({ type: 'SET_TRACKING', enabled: enabled.checked }); await refresh(); }
  catch { enabled.checked = !enabled.checked; status.textContent = 'Could not change tracking. Try again.'; }
  finally { enabled.disabled = false; }
});
document.getElementById('back')!.addEventListener('click', () => { selected = null; render(); });
document.getElementById('more')!.addEventListener('click', () => { shown += 100; render(); });
document.getElementById('clear')!.addEventListener('click', () => dialog.showModal());
document.getElementById('cancel-clear')!.addEventListener('click', () => dialog.close());
document.getElementById('confirm-clear')!.addEventListener('click', async (event) => {
  const button = event.currentTarget as HTMLButtonElement;
  button.disabled = true; ++generation;
  try { await send({ type: 'CLEAR_STATISTICS' }); items = []; selected = null; render(); dialog.close(); status.textContent = 'History cleared.'; }
  catch { status.textContent = 'Could not clear history. Try again.'; dialog.close(); }
  finally { button.disabled = false; }
});
void refresh();
