import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_VAULT_FRAMES,
  buildEngineSectors,
  computePrefetchWindow,
  formatFrameFileName,
  planFrameExtraction,
  resolveFrameIndex,
} from './protectedEngine.ts';

test('planFrameExtraction scales FPS smoothly and never exceeds MAX_VAULT_FRAMES', () => {
  const shortPlan = planFrameExtraction(12, '9:16');
  assert.equal(shortPlan.fps, 12);
  assert.equal(shortPlan.maxWidth, 540);
  assert.ok(shortPlan.expectedFrames >= 120 && shortPlan.expectedFrames <= MAX_VAULT_FRAMES);

  const longPlan = planFrameExtraction(900, '16:9');
  assert.equal(longPlan.maxWidth, 720);
  assert.ok(longPlan.expectedFrames <= MAX_VAULT_FRAMES);
  assert.ok(longPlan.fps >= 1);
});

test('resolveFrameIndex clamps timestamps safely between 1 and totalFrames', () => {
  assert.equal(resolveFrameIndex(-2, 10, 50), 1);
  assert.equal(resolveFrameIndex(0, 10, 50), 1);
  assert.equal(resolveFrameIndex(1.5, 10, 50), 16);
  assert.equal(resolveFrameIndex(99, 10, 50), 50);
  assert.equal(resolveFrameIndex(1.5, 10, 0), 1);
});

test('computePrefetchWindow returns bounded 1-based lookahead indices', () => {
  assert.deepEqual(computePrefetchWindow(1, 5, 3), [1, 2, 3, 4]);
  assert.deepEqual(computePrefetchWindow(4, 5, 6), [4, 5]);
  assert.deepEqual(computePrefetchWindow(1, 0, 5), []);
});

test('formatFrameFileName zero-pads frame indices cleanly', () => {
  assert.equal(formatFrameFileName(1), 'f_00001.jpg');
  assert.equal(formatFrameFileName(42), 'f_00042.jpg');
  assert.equal(formatFrameFileName(1234), 'f_01234.jpg');
});

test('buildEngineSectors lists all four processing sectors in order', () => {
  const sectors = buildEngineSectors({
    uploaded: true,
    audioSeparated: true,
    framesExtracted: false,
    protectedReady: false,
  });
  assert.equal(sectors.length, 4);
  assert.equal(sectors[0].done, true);
  assert.equal(sectors[1].done, true);
  assert.equal(sectors[2].done, false);
  assert.equal(sectors[3].done, false);
});
