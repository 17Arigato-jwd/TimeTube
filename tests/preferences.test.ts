import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePreferences, patchPreferences } from '../src/core/preferences';
import { applyDisplayPreferences } from '../src/content/display';
import { JSDOM } from 'jsdom';

test('missing display settings migrate safely and invalid writes are rejected', () => {
  assert.equal(normalizePreferences(null).thumbnailMode, 'normal');
  assert.equal(normalizePreferences({ thumbnailMode: 'broken' }).thumbnailMode, 'normal');
  assert.throws(() => patchPreferences(normalizePreferences(null), { thumbnailMode: 'broken' }));
});

test('thumbnail preferences are reversible without removing card titles or links', () => {
  const dom = new JSDOM('<ytd-video-renderer><a href="/watch?v=abc">Title</a></ytd-video-renderer>');
  const previous = { document: globalThis.document, window: globalThis.window };
  Object.assign(globalThis, { document: dom.window.document, window: dom.window });
  try {
    for (const thumbnailMode of ['hide', 'generic', 'normal'] as const) {
      applyDisplayPreferences({ ...normalizePreferences(null), thumbnailMode });
      assert.equal(document.documentElement.getAttribute('data-timetube-thumbnails'), thumbnailMode === 'normal' ? null : thumbnailMode);
      assert.equal(document.querySelector('a')?.textContent, 'Title');
    }
  } finally { Object.assign(globalThis, previous); dom.window.close(); }
});
