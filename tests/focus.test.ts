import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { normalizePreferences } from '../src/core/preferences';
import { applyDisplayPreferences } from '../src/content/display';

test('focused layout restores its own flags and reacts to navigation without changing thumbnail choices', () => {
  const dom = new JSDOM('<main>Page</main>', { url: 'https://www.youtube.com/' });
  const old = { document: globalThis.document, window: globalThis.window };
  Object.assign(globalThis, { document: dom.window.document, window: dom.window });
  try {
    const prefs = normalizePreferences({ focused: true, hideHome: true, thumbnailMode: 'generic' });
    applyDisplayPreferences(prefs);
    assert.equal(document.documentElement.getAttribute('data-timetube-focus-home'), 'true');
    dom.reconfigure({ url: 'https://www.youtube.com/results?search_query=lecture' });
    applyDisplayPreferences(prefs);
    assert.equal(document.documentElement.hasAttribute('data-timetube-focus-home'), false);
    applyDisplayPreferences({ ...prefs, focused: false });
    for (const flag of ['home', 'shorts', 'related', 'endscreen']) assert.equal(document.documentElement.hasAttribute(`data-timetube-focus-${flag}`), false);
    assert.equal(document.documentElement.getAttribute('data-timetube-thumbnails'), 'generic');
  } finally { Object.assign(globalThis, old); dom.window.close(); }
});
