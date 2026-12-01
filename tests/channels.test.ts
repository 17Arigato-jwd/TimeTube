import test from 'node:test';
import assert from 'node:assert/strict';
import { channelAllowed, channelKey, normalizeChannels } from '../src/core/channels';
import { channelFromCard } from '../src/content/channels';
import { JSDOM } from 'jsdom';

test('channel identity accepts YouTube IDs/handles and rejects lookalike hosts', () => {
  assert.equal(channelKey('https://youtube.com/@Creator/videos'), '@creator');
  assert.equal(channelKey('https://youtube.com.evil.test/@Creator'), null);
  assert.equal(channelKey('javascript:alert(1)'), null);
  assert.equal(channelKey('Display name'), null);
  assert.equal(channelKey('/channel/UCabcdefghijklmnopqrstuv'), 'UCabcdefghijklmnopqrstuv');
});
test('blocklist wins; unknown channels remain visible; allowlist-only is explicit', () => {
  const list = normalizeChannels([{ key: '@creator', name: 'Creator' }]);
  assert.equal(channelAllowed(['@creator'], list, list, true), false);
  assert.equal(channelAllowed(['@creator'], list, [], true), true);
  assert.equal(channelAllowed(['@other'], list, [], true), false);
  assert.equal(channelAllowed(['@other'], [], [], false), true);
  assert.equal(channelAllowed([], list, list, true), true);
});
test('cards prefer channel IDs while preserving handle aliases', () => {
  const dom = new JSDOM('<article><a href="/channel/UCabcdefghijklmnopqrstuv">Creator</a><a href="/@Creator">Creator</a></article>');
  const channel = channelFromCard(dom.window.document.querySelector('article')!);
  assert.equal(channel?.key, 'UCabcdefghijklmnopqrstuv');
  assert.ok(channel?.aliases.includes('@creator'));
  dom.window.close();
});
