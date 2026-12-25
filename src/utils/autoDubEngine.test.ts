import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignDistinctCharacterVoices,
  autoFixDubTimeline,
  canonicalSpeakerId,
  lockSpeakerVoice,
  normalizeRecommendedSfx,
  runWithConcurrency,
} from './autoDubEngine';
import type { DubSegment } from '../types/dubbing';

test('assignDistinctCharacterVoices gives multiple male characters distinct voices and locks them across chunks', () => {
  const assigned = assignDistinctCharacterVoices([
    { id: 'spk-1', label: 'Hero', profile: 'Male', confidence: 0.95 },
    { id: 'spk-2', label: 'Friend', profile: 'Male', confidence: 0.92 },
  ]);
  assert.equal(assigned.length, 2);
  assert.notEqual(assigned[0].customVoice, assigned[1].customVoice);
  assert.equal(assigned[0].customVoice, 'Charon');
  assert.equal(assigned[1].customVoice, 'Fenrir');
  assert.equal(assigned[0].voiceLocked, true);

  // Subsequent chunk attempting to change spk_1 voice must preserve Charon locked!
  const chunk2 = assignDistinctCharacterVoices(
    [{ id: 'spk_1', label: 'Hero', profile: 'Male', suggestedVoice: 'Fenrir' }],
    assigned
  );
  assert.equal(chunk2.length, 2);
  assert.equal(chunk2[0].customVoice, 'Charon');
});

test('assignDistinctCharacterVoices assigns natural voices for female, child, and animal', () => {
  const assigned = assignDistinctCharacterVoices([
    { id: 's1', label: 'Woman', profile: 'Female' },
    { id: 's2', label: 'Kid', profile: 'Child' },
    { id: 's3', label: 'Dog', profile: 'Animal' },
  ]);
  assert.equal(assigned[0].customVoice, 'Kore');
  assert.equal(assigned[1].customVoice, 'Zephyr');
  assert.equal(assigned[2].customVoice, 'Puck');
});

test('lockSpeakerVoice updates fixed voice for one character cleanly', () => {
  const initial = assignDistinctCharacterVoices([
    { id: 'spk-1', label: 'Narrator', profile: 'Male' },
    { id: 'spk-2', label: 'Co-host', profile: 'Female' },
  ]);
  const updated = lockSpeakerVoice(initial, 'spk-1', 'Fenrir');
  assert.equal(updated[0].customVoice, 'Fenrir');
  assert.equal(updated[0].voiceLocked, true);
  assert.equal(updated[1].customVoice, 'Kore');
});

test('autoFixDubTimeline resolves overlapping lines and adjusts sync playback rates', () => {
  const raw: DubSegment[] = [
    {
      id: 'p1',
      chunkIndex: 0,
      speakerId: 'spk-1',
      kind: 'speech',
      startSec: 1.0,
      endSec: 4.0,
      originalText: 'Line one',
      translatedText: 'Linea uno',
      emotion: 'calm',
      energy: 'moderate',
      synthesizedDurationSec: 3.8,
      status: 'ready',
    },
    {
      id: 'p2',
      chunkIndex: 0,
      speakerId: 'spk-2',
      kind: 'speech',
      startSec: 3.2, // overlaps p1!
      endSec: 5.5,
      originalText: 'Line two',
      translatedText: 'Linea dos',
      emotion: 'happy',
      energy: 'energetic',
      synthesizedDurationSec: 2.3,
      status: 'ready',
    },
  ];
  const { segments, fixedCount } = autoFixDubTimeline(raw, 20);
  assert.ok(fixedCount > 0);
  assert.ok(segments[0].endSec < segments[1].startSec);
  assert.ok((segments[0].playbackRate ?? 1) >= 0.85 && (segments[0].playbackRate ?? 1) <= 1.32);
});

test('canonicalSpeakerId and runWithConcurrency work deterministically', async () => {
  assert.equal(canonicalSpeakerId('SPK_01 '), 'spk-01');
  const seen: number[] = [];
  await runWithConcurrency([10, 20, 30, 40], 2, async (item) => {
    seen.push(item);
  });
  assert.deepEqual(seen.sort((a, b) => a - b), [10, 20, 30, 40]);
});

test('normalizeRecommendedSfx validates allowed SFX presets safely', () => {
  assert.equal(normalizeRecommendedSfx('rain_city'), 'rain_city');
  assert.equal(normalizeRecommendedSfx('UNKNOWN_SFX'), 'none');
  assert.equal(normalizeRecommendedSfx(undefined), 'none');
});
