import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createShortBadges } from '../src/content/short-badges';

test('Shorts badges work without a session and handle duplicate and recycled cards', async () => {
  const dom = new JSDOM('<ytm-shorts-lockup-view-model><a href="/shorts/abcdef12345"></a></ytm-shorts-lockup-view-model>');
  const previous = { document: globalThis.document, IntersectionObserver: globalThis.IntersectionObserver };
  let callback: IntersectionObserverCallback;
  const targets = new Set<Element>();
  Object.assign(globalThis, { document: dom.window.document, IntersectionObserver: class {
    constructor(cb: IntersectionObserverCallback) { callback = cb; }
    observe(el: Element) { targets.add(el); }
    unobserve(el: Element) { targets.delete(el); }
    disconnect() { targets.clear(); }
  } });
  try {
    let requests = 0;
    const cache = new Map<string, number>();
    const badges = createShortBadges(cache, async () => { requests++; return 42; }, () => {});
    badges.scan(true, false);
    assert.equal(targets.size, 1);
    callback!([...targets].map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry), {} as IntersectionObserver);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(document.querySelector('.yt-timefit-short-duration')?.textContent, '0:42');
    document.body.insertAdjacentHTML('beforeend', '<ytm-shorts-lockup-view-model><a href="/shorts/abcdef12345"></a></ytm-shorts-lockup-view-model>');
    badges.scan(true, false);
    assert.equal(document.querySelectorAll('.yt-timefit-short-duration').length, 2);
    assert.equal(requests, 1);
    document.querySelector('a')!.setAttribute('href', '/shorts/other123456');
    badges.scan(true, false);
    assert.equal(document.querySelectorAll('.yt-timefit-short-duration').length, 1);
    badges.scan(false, false);
    assert.equal(document.querySelectorAll('.yt-timefit-short-duration').length, 0);
    assert.equal(targets.size, 0);
    badges.disconnect();
  } finally { Object.assign(globalThis, previous); dom.window.close(); }
});
