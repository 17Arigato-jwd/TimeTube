import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSessionSnapshot, evaluateVideoCandidate, resolveBudgetBounds, videoLengthError } from '../src/core/policy';
import { INITIAL_PERSISTED_STATE } from '../src/core/types';

test('minimum and maximum are inclusive, default-compatible, and obey hide/dim', () => {
  for (const action of ['hide', 'dim'] as const) {
    const state = { ...INITIAL_PERSISTED_STATE, status: 'active' as const, spec: { mode: 'maxLength' as const, minMinutes: 5, maxMinutes: 10 }, policy: { ...INITIAL_PERSISTED_STATE.policy, exceedAction: action } };
    const snapshot = buildSessionSnapshot(state, Date.now());
    for (const [seconds, expected] of [[299, action], [300, 'allow'], [600, 'allow'], [601, action]] as const) {
      assert.equal(evaluateVideoCandidate({ id: 'v', kind: 'video', durationSeconds: seconds }, snapshot), expected);
    }
    const legacy = buildSessionSnapshot({ ...state, spec: { mode: 'maxLength', maxMinutes: 10 } }, Date.now());
    assert.equal(evaluateVideoCandidate({ id: 'v', kind: 'video', durationSeconds: 1 }, legacy), 'allow');
    assert.equal(evaluateVideoCandidate({ id: 'v', kind: 'short', durationSeconds: null }, snapshot), 'allow');
  }
});

test('invalid ranges cannot start through the background policy', () => {
  for (const [min, max] of [[-1, 10], [11, 10], [0, 0], [NaN, 10], [0, Infinity], [0.5, 10], [0, 241]]) {
    assert.ok(videoLengthError(min!, max!));
    assert.throws(() => resolveBudgetBounds({ mode: 'maxLength', minMinutes: min!, maxMinutes: max! }, Date.now()));
  }
  assert.equal(videoLengthError(0, 10), null);
  assert.equal(videoLengthError(10, 10), null);
});
