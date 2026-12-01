import test from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB, IDBKeyRange } from 'fake-indexeddb';
import { advanceTracking, dateKey, newCursor, periodStart, type TrackedItem, type UsageRow } from '../src/core/tracker';
import { identifyTrackedItem } from '../src/content/tracker';
import { runTrackerMessage } from '../src/background/tracker';
const item: TrackedItem = { id: 'abcdefghijk', title: 'Lesson', kind: 'video' };

test('activity intervals split at midnight and expire stale heartbeats', () => {
  const midnight = new Date(2026, 11, 1, 0, 0, 0).getTime();
  const from = midnight - 2000;
  const cursor = { ...newCursor(from), samples: { tab: { at: from, item, active: true, visible: true } } };
  const rows = advanceTracking(cursor, midnight + 10_000);
  assert.deepEqual(rows.map((row) => row.ms), [2000, 3000]);
  assert.deepEqual(rows.map((row) => row.day), [dateKey(from), dateKey(midnight)]);
  assert.deepEqual(advanceTracking(cursor, from - 1), []);
  assert.deepEqual(advanceTracking({ ...cursor, enabled: false }, midnight), []);
});

test('overlapping tabs count once and the visible item wins', () => {
  const cursor = { ...newCursor(10000), samples: {
    a: { at: 10000, item, active: true, visible: false },
    b: { at: 10000, item: { ...item, id: 'other', kind: 'short' as const }, active: true, visible: true },
  } };
  const rows = advanceTracking(cursor, 12000);
  assert.equal(rows.reduce((sum, row) => sum + row.ms, 0), 2000);
  assert.equal(rows[0]?.id, 'other');
  assert.equal(periodStart('week', new Date(2026, 11, 6).getTime()), '2026-11-30');
});

test('only identifiable item pages create categories, never feed previews', () => {
  assert.equal(identifyTrackedItem('/', '', 'Home', false), null);
  assert.equal(identifyTrackedItem('/watch', '?v=abcdefghijk', 'Lesson', false)?.kind, 'video');
  assert.equal(identifyTrackedItem('/watch', '?v=abcdefghijk', 'Live', true)?.kind, 'livestream');
  assert.equal(identifyTrackedItem('/shorts/abcdefghijk', '', 'Short', false)?.kind, 'short');
  assert.equal(identifyTrackedItem('/post/Ug123', '', 'Post', false)?.kind, 'post');
  assert.equal(identifyTrackedItem('/playables/Ug456', '', 'Game', false)?.kind, 'game');
  assert.equal(identifyTrackedItem('/watch', '?v=%3Cscript%3E', 'Bad', false), null);
});

test('database persists enabled-by-default usage, pause, concurrent tabs, and atomic clear', async () => {
  Object.assign(globalThis, { indexedDB, IDBKeyRange });
  const originalNow = Date.now;
  let now = new Date(2026, 11, 1, 12).getTime();
  Date.now = () => now;
  const sender = { tab: { id: 1 } };
  const sample = { type: 'TRACK_ACTIVITY', documentId: 'doc-a', active: true, visible: true, item };
  const stats = () => runTrackerMessage({ type: 'GET_STATISTICS', period: 'today' }) as Promise<{ items: UsageRow[]; enabled: boolean }>;
  try {
    assert.equal((await stats()).enabled, true);
    await runTrackerMessage(sample, sender);
    now += 2000;
    await runTrackerMessage({ ...sample, documentId: 'doc-b', visible: false, item: { ...item, id: 'second' } }, { tab: { id: 2 } });
    now += 1000;
    await runTrackerMessage({ ...sample, active: false }, sender);
    let data = await stats();
    assert.equal(data.items.reduce((sum, row) => sum + row.ms, 0), 3000);
    now += 1000;
    data = await stats();
    assert.equal(data.items.reduce((sum, row) => sum + row.ms, 0), 4000);
    assert.equal(data.items.find((row) => row.id === 'second')?.ms, 1000);
    await runTrackerMessage({ type: 'SET_TRACKING', enabled: false });
    now += 2000;
    await runTrackerMessage(sample, sender);
    assert.equal((await stats()).items.reduce((sum, row) => sum + row.ms, 0), 4000);
    await runTrackerMessage({ type: 'CLEAR_STATISTICS' });
    data = await stats();
    assert.equal(data.enabled, false);
    assert.deepEqual(data.items, []);
    await runTrackerMessage({ type: 'SET_TRACKING', enabled: true });
    await runTrackerMessage(sample, sender);
    now += 1000;
    await Promise.all([runTrackerMessage({ type: 'CLEAR_STATISTICS' }), runTrackerMessage(sample, sender)]);
    assert.deepEqual((await stats()).items, []);
    now += 1000;
    assert.equal((await stats()).items[0]?.ms, 1000);
    now += 60_000;
    assert.equal((await stats()).items[0]?.ms, 5000);
  } finally { Date.now = originalNow; }
});
