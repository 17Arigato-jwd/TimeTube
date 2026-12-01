export const CONTENT_KINDS = ['video', 'short', 'livestream', 'post', 'game'] as const;
export type ContentKind = typeof CONTENT_KINDS[number];
export interface TrackedItem { id: string; kind: ContentKind; title: string }
export interface ActivitySample { at: number; visible: boolean; active: boolean; item: TrackedItem | null }
export interface TrackingCursor { at: number; enabled: boolean; samples: Record<string, ActivitySample> }
export interface UsageRow extends TrackedItem { day: string; ms: number }
export const SAMPLE_TTL = 5000;
export function dateKey(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function newCursor(now: number): TrackingCursor { return { at: now, enabled: true, samples: {} }; }
export function normalizeTrackedItem(value: unknown): TrackedItem | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<TrackedItem>;
  if (!CONTENT_KINDS.includes(raw.kind!) || typeof raw.id !== 'string' || !/^[a-zA-Z0-9_-]{1,150}$/.test(raw.id)) return null;
  return { id: raw.id, kind: raw.kind!, title: typeof raw.title === 'string' ? raw.title.replace(/[\u0000-\u001f]/g, '').slice(0, 200) : raw.id };
}
export function advanceTracking(cursor: TrackingCursor, now: number): UsageRow[] {
  if (!cursor.enabled || now <= cursor.at) return [];
  const rows: UsageRow[] = [];
  let from = cursor.at;
  const samples = Object.entries(cursor.samples).filter(([, sample]) => sample.active && sample.item && sample.at <= now);
  while (from < now) {
    const eligible = samples.filter(([, sample]) => sample.at <= from && sample.at + SAMPLE_TTL > from)
      .sort(([keyA, a], [keyB, b]) => Number(b.visible) - Number(a.visible) || keyA.localeCompare(keyB));
    const selected = eligible[0]?.[1];
    if (!selected?.item) break;
    const midnight = new Date(from);
    midnight.setHours(24, 0, 0, 0);
    const until = Math.min(now, midnight.getTime(), ...eligible.map(([, sample]) => sample.at + SAMPLE_TTL));
    if (until <= from) break;
    rows.push({ ...selected.item, day: dateKey(from), ms: until - from });
    from = until;
  }
  return rows;
}
export function periodStart(period: 'today' | 'week' | 'all', now: number): string | null {
  if (period === 'all') return null;
  const date = new Date(now);
  if (period === 'week') date.setDate(date.getDate() - (date.getDay() + 6) % 7);
  return dateKey(date.getTime());
}
