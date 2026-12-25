import test from 'node:test';
import assert from 'node:assert/strict';
import { assignDistinctCharacterVoices, normalizeRecommendedSfx } from './autoDubEngine';

test('assignDistinctCharacterVoices gives multiple male characters distinct voices', () => {
  const assigned = assignDistinctCharacterVoices([
    { id: 'spk-1', label: 'Hero', profile: 'Male', confidence: 0.95 },
    { id: 'spk-2', label: 'Friend', profile: 'Male', confidence: 0.92 },
  ]);
  assert.equal(assigned.length, 2);
  assert.notEqual(assigned[0].customVoice, assigned[1].customVoice);
  assert.equal(assigned[0].customVoice, 'Charon');
  assert.equal(assigned[1].customVoice, 'Fenrir');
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

test('normalizeRecommendedSfx validates allowed SFX presets safely', () => {
  assert.equal(normalizeRecommendedSfx('rain_city'), 'rain_city');
  assert.equal(normalizeRecommendedSfx('UNKNOWN_SFX'), 'none');
  assert.equal(normalizeRecommendedSfx(undefined), 'none');
});
