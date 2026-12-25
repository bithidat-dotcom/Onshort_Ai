import test from 'node:test';
import assert from 'node:assert/strict';
import { mapSoundLabelToSfxPreset } from './sfxEngine';

test('mapSoundLabelToSfxPreset maps detected ambience cues to matching real-time SFX presets', () => {
  assert.equal(mapSoundLabelToSfxPreset('Heavy rain in Seoul alley'), 'rain_city');
  assert.equal(mapSoundLabelToSfxPreset('Night storm thunder'), 'rain_city');
  assert.equal(mapSoundLabelToSfxPreset('Soft coastal wind'), 'night_breeze');
  assert.equal(mapSoundLabelToSfxPreset('Royal palace lanterns'), 'palace_drone');
  assert.equal(mapSoundLabelToSfxPreset('Noir thriller tension'), 'suspense_pulse');
  assert.equal(mapSoundLabelToSfxPreset('Rolling ocean waves'), 'ocean_waves');
  assert.equal(mapSoundLabelToSfxPreset('Midnight noodle steam hiss'), 'kitchen_steam');
  assert.equal(mapSoundLabelToSfxPreset('Orbit spacecraft hum'), 'space_hum');
  assert.equal(mapSoundLabelToSfxPreset('Park birds chirping'), 'park_birds');
  assert.equal(mapSoundLabelToSfxPreset('Unrelated silence'), 'none');
  assert.equal(mapSoundLabelToSfxPreset(undefined), 'none');
});
