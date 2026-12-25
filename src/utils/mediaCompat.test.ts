import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseTranscodeMode,
  formatCodecBadge,
  formatResolutionLabel,
  getFileExtension,
  shouldAutoUseUniversalEngine,
} from './mediaCompat';

test('shouldAutoUseUniversalEngine flags MKV, AVI, FLV, WMV, TS, and 3GP for built-in playback', () => {
  assert.equal(shouldAutoUseUniversalEngine('movie.mkv'), true);
  assert.equal(shouldAutoUseUniversalEngine('episode.AVI'), true);
  assert.equal(shouldAutoUseUniversalEngine('clip.flv'), true);
  assert.equal(shouldAutoUseUniversalEngine('drama.wmv'), true);
  assert.equal(shouldAutoUseUniversalEngine('stream.ts'), true);
  assert.equal(shouldAutoUseUniversalEngine('phone.3gp'), true);
  assert.equal(shouldAutoUseUniversalEngine('video.bin', 'video/x-matroska'), true);
  assert.equal(shouldAutoUseUniversalEngine('clip.mp4', 'video/mp4'), false);
  assert.equal(shouldAutoUseUniversalEngine('clip.webm', 'video/webm'), false);
});

test('chooseTranscodeMode picks direct, fast remux, or full H.264 transcode accurately', () => {
  assert.equal(chooseTranscodeMode('h264', 'aac', '.mp4'), 'direct');
  assert.equal(chooseTranscodeMode('vp9', 'opus', '.webm'), 'direct');
  assert.equal(chooseTranscodeMode('h264', 'ac3', '.mkv'), 'remux');
  assert.equal(chooseTranscodeMode('h264', 'dts', '.mov'), 'remux');
  assert.equal(chooseTranscodeMode('h264', 'ac3', '.mp4'), 'remux');
  assert.equal(chooseTranscodeMode('hevc', 'aac', '.mkv'), 'transcode');
  assert.equal(chooseTranscodeMode('mpeg4', 'mp3', '.avi'), 'transcode');
  assert.equal(chooseTranscodeMode('wmv3', 'wmav2', '.wmv'), 'transcode');
});

test('formatResolutionLabel and formatCodecBadge format clean player metadata', () => {
  assert.equal(getFileExtension('Seoul.Rain.Ep01.MKV'), '.mkv');
  assert.equal(formatResolutionLabel(1920, 1080), '1080p');
  assert.equal(formatResolutionLabel(1280, 720), '720p');
  assert.equal(formatResolutionLabel(3840, 2160), '4K');
  assert.equal(
    formatCodecBadge({
      videoCodec: 'hevc',
      audioCodec: 'ac3',
      width: 1920,
      height: 1080,
      durationSec: 120,
      audioTracks: [],
      subtitleTracks: [],
    }),
    'HEVC · AC3 · 1080p'
  );
});
