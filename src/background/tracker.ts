import { advanceTracking, CONTENT_KINDS, dateKey, newCursor, normalizeTrackedItem, periodStart, SAMPLE_TTL, type TrackingCursor, type UsageRow } from '../core/tracker';
import { webext } from '../shared/webext';
export interface TrackerMessage { type: string; documentId?: string; active?: boolean; visible?: boolean; item?: unknown; enabled?: boolean; period?: 'today' | 'week' | 'all' }
let database: Promise<IDBDatabase> | undefined;
let queue: Promise<unknown> = Promise.resolve();
function openDatabase(): Promise<IDBDatabase> {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('TimeTubeUsage', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('usage', { keyPath: ['day', 'kind', 'id'] }).createIndex('day', 'day');
      db.createObjectStore('meta');
    };
    request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); database = undefined; }; resolve(request.result); };
    request.onerror = () => { database = undefined; reject(request.error); };
  });
}
function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { operation.onsuccess = () => resolve(operation.result); operation.onerror = () => reject(operation.error); });
}
function complete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('History could not be saved'));
  });
}
async function update(message: TrackerMessage, sender: unknown): Promise<unknown> {
  if (message.type === 'OPEN_STATISTICS') {
    await webext.tabs.create({ url: webext.runtime.getURL('popup/statistics.html') }); return {};
  }
  const tab = (sender as { tab?: { id?: number; url?: string }; url?: string })?.tab;
  if (message.type === 'TRACK_ACTIVITY' && (tab?.id === undefined || typeof message.documentId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(message.documentId))) return {};
  if (message.type === 'SET_TRACKING' && typeof message.enabled !== 'boolean') throw new Error('Invalid tracking setting');
  const db = await openDatabase();
  const transaction = db.transaction(['usage', 'meta'], 'readwrite');
  const done = complete(transaction);
  const meta = transaction.objectStore('meta');
  const usage = transaction.objectStore('usage');
  try {
    const now = Date.now();
    let cursor = await request(meta.get('cursor')) as TrackingCursor | undefined ?? newCursor(now);
    if (message.type === 'CLEAR_STATISTICS') {
      usage.clear();
      cursor = { ...newCursor(now), enabled: cursor.enabled };
    } else {
      for (const row of advanceTracking(cursor, now)) {
        const previous = await request(usage.get([row.day, row.kind, row.id])) as UsageRow | undefined;
        usage.put({ ...row, ms: (previous?.ms ?? 0) + row.ms });
      }
      cursor.at = now;
      for (const [key, sample] of Object.entries(cursor.samples)) if (now - sample.at >= SAMPLE_TTL || sample.at > now) delete cursor.samples[key];
      if (message.type === 'SET_TRACKING') { cursor.enabled = message.enabled!; cursor.samples = {}; }
      if (message.type === 'TRACK_ACTIVITY' && cursor.enabled) {
        const key = `${tab!.id}:${message.documentId}`;
        for (const existing of Object.keys(cursor.samples)) if (existing.startsWith(`${tab!.id}:`) && existing !== key) delete cursor.samples[existing];
        cursor.samples[key] = { at: now, active: message.active === true, visible: message.visible === true, item: normalizeTrackedItem(message.item) };
      }
      if (message.type === 'TRACKER_TAB_CLOSED') {
        for (const key of Object.keys(cursor.samples)) if (key.startsWith(`${tab?.id}:`)) delete cursor.samples[key];
      }
    }
    meta.put(cursor, 'cursor');
    await done;
    if (message.type !== 'GET_STATISTICS') return { enabled: cursor.enabled };
    const period = message.period === 'today' || message.period === 'week' ? message.period : 'all';
    const from = periodStart(period, now);
    const until = dateKey(now);
    const read = db.transaction('usage', 'readonly');
    const items = new Map<string, UsageRow>();
    await new Promise<void>((resolve, reject) => {
      const scan = read.objectStore('usage').index('day').openCursor(from ? IDBKeyRange.bound(from, until) : undefined);
      scan.onerror = () => reject(scan.error);
      scan.onsuccess = () => {
        const entry = scan.result;
        if (!entry) { resolve(); return; }
        const row = entry.value as UsageRow;
        if (CONTENT_KINDS.includes(row.kind) && Number.isFinite(row.ms) && row.ms > 0) {
          const key = `${row.kind}:${row.id}`;
          const previous = items.get(key);
          items.set(key, { ...row, ms: (previous?.ms ?? 0) + row.ms });
        }
        entry.continue();
      };
    });
    return { enabled: cursor.enabled, items: [...items.values()].sort((a, b) => b.ms - a.ms), period, updatedAt: now };
  } catch (error) {
    try { transaction.abort(); } catch { }
    await done.catch(() => undefined);
    throw error;
  }
}
export function runTrackerMessage(message: TrackerMessage, sender?: unknown): Promise<unknown> {
  const next = queue.then(() => update(message, sender));
  queue = next.catch(() => undefined);
  return next;
}
