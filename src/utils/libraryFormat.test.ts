import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanVideoTitle,
  computeUploadPercent,
  formatBytes,
  formatShortDuration,
} from './libraryFormat';

test('formatBytes formats bytes, KB, MB, and GB cleanly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5.25 * 1024 * 1024), '5.3 MB');
});

test('computeUploadPercent clamps safely between 0 and 100', () => {
  assert.equal(computeUploadPercent(0, 0), 0);
  assert.equal(computeUploadPercent(50, 100), 50);
  assert.equal(computeUploadPercent(120, 100), 100);
  assert.equal(computeUploadPercent(-10, 100), 0);
});

test('cleanVideoTitle prefers explicit title and falls back to filename', () => {
  assert.equal(cleanVideoTitle('My Drama Clip', 'ep_01.mp4'), 'My Drama Clip');
  assert.equal(cleanVideoTitle('   ', 'my_cool-short.mkv'), 'my cool short');
});

test('formatShortDuration emits m:ss format', () => {
  assert.equal(formatShortDuration(0), '0:00');
  assert.equal(formatShortDuration(65), '1:05');
  assert.equal(formatShortDuration(12), '0:12');
});
