import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSrtContent,
  buildVttContent,
  computeDuckingGain,
  computePlaybackRate,
  computeRmsGain,
  findActiveSegments,
  formatSrtTime,
  formatTimecode,
  planAudioChunks,
  shouldSynthesizeSegment,
  validateVideoFile,
} from './dubbingLogic';
import { DEFAULT_MIX_SETTINGS, type DubSegment, type Speaker } from '../types/dubbing';

function makeSegment(overrides: Partial<DubSegment> = {}): DubSegment {
  return {
    id: 'seg-1',
    chunkIndex: 0,
    speakerId: 'spk-1',
    kind: 'speech',
    startSec: 2,
    endSec: 6,
    originalText: 'Look at that sunny park.',
    translatedText: 'Mira ese parque soleado.',
    emotion: 'warm',
    energy: 'moderate',
    status: 'ready',
    ...overrides,
  };
}

test('validateVideoFile accepts mp4, mov, webm, mkv and rejects invalid formats', () => {
  assert.equal(validateVideoFile({ name: 'clip.mp4', size: 1024, type: 'video/mp4' }).valid, true);
  assert.equal(validateVideoFile({ name: 'scene.MOV', size: 2048, type: 'video/quicktime' }).valid, true);
  assert.equal(validateVideoFile({ name: 'demo.webm', size: 4096, type: 'video/webm' }).valid, true);
  assert.equal(validateVideoFile({ name: 'movie.mkv', size: 8192, type: '' }).valid, true);

  const badExt = validateVideoFile({ name: 'notes.pdf', size: 500, type: 'application/pdf' });
  assert.equal(badExt.valid, false);

  const empty = validateVideoFile({ name: 'clip.mp4', size: 0, type: 'video/mp4' });
  assert.equal(empty.valid, false);
});

test('timecode and SRT formatting produce tabular zero-padded output', () => {
  assert.equal(formatTimecode(0), '00:00.0');
  assert.equal(formatTimecode(65.4), '01:05.4');
  assert.equal(formatTimecode(3661.2), '1:01:01.2');
  assert.equal(formatSrtTime(1.234), '00:00:01,234');
  assert.equal(formatSrtTime(3723.05), '01:02:03,050');
});

test('planAudioChunks makes the first chunk shorter and merges tiny trailing tails', () => {
  const short = planAudioChunks(12, 18, 28);
  assert.equal(short.length, 1);
  assert.equal(short[0].startSec, 0);
  assert.equal(short[0].endSec, 12);

  const multi = planAudioChunks(48, 18, 28);
  assert.equal(multi.length, 2);
  assert.equal(multi[0].durationSec, 18);
  assert.equal(multi[1].startSec, 18);
  assert.equal(multi[1].endSec, 48); // absorbs 2s tail rather than making a 2s stub
});

test('computeDuckingGain smoothly ducks original audio during speech and preserves animal sounds by default', () => {
  const speech = makeSegment({ id: 's1', startSec: 2, endSec: 5, kind: 'speech' });
  const bark = makeSegment({ id: 'a1', startSec: 8, endSec: 10, kind: 'animal_sound' });

  // Well outside speech -> full volume
  assert.equal(computeDuckingGain(0.5, [speech, bark], DEFAULT_MIX_SETTINGS, 0.25), 1);
  // Halfway into ramp -> smooth midpoint duck
  const midRamp = computeDuckingGain(1.875, [speech, bark], DEFAULT_MIX_SETTINGS, 0.25);
  assert.ok(midRamp > DEFAULT_MIX_SETTINGS.duckingLevel && midRamp < 1);
  // Inside speech -> ducked floor
  assert.equal(
    computeDuckingGain(3.5, [speech, bark], DEFAULT_MIX_SETTINGS, 0.25),
    DEFAULT_MIX_SETTINGS.duckingLevel
  );
  // Inside animal bark with preserve_sounds -> stays full volume
  assert.equal(computeDuckingGain(9.0, [speech, bark], DEFAULT_MIX_SETTINGS, 0.25), 1);
  // Inside animal bark with stylized_dub -> ducks original bark
  assert.equal(
    computeDuckingGain(9.0, [speech, bark], {
      ...DEFAULT_MIX_SETTINGS,
      animalDubMode: 'stylized_dub',
    }, 0.25),
    DEFAULT_MIX_SETTINGS.duckingLevel
  );
});

test('shouldSynthesizeSegment respects animal dub mode', () => {
  assert.equal(shouldSynthesizeSegment({ kind: 'speech' }, 'preserve_sounds'), true);
  assert.equal(shouldSynthesizeSegment({ kind: 'sfx_ambience' }, 'stylized_dub'), false);
  assert.equal(shouldSynthesizeSegment({ kind: 'animal_sound' }, 'preserve_sounds'), false);
  assert.equal(shouldSynthesizeSegment({ kind: 'animal_sound' }, 'stylized_dub'), true);
});

test('computePlaybackRate clamps within natural range and ignores tiny drift', () => {
  assert.equal(computePlaybackRate(4.1, 4.0, true), 1.0);
  assert.equal(computePlaybackRate(6.0, 4.0, true), 1.32);
  assert.equal(computePlaybackRate(2.0, 4.0, true), 0.85);
  assert.equal(computePlaybackRate(5.2, 4.0, true), 1.3);
  assert.equal(computePlaybackRate(5.2, 4.0, false), 1.0);
});

test('computeRmsGain normalizes loudness safely without amplifying silence', () => {
  assert.equal(computeRmsGain(0.001, 0.14), 1.0);
  assert.equal(computeRmsGain(0.07, 0.14), 1.9); // capped
  assert.equal(computeRmsGain(0.14, 0.14), 1.0);
  assert.equal(computeRmsGain(0.4, 0.14), 0.5); // floored
});

test('buildSrtContent and buildVttContent emit side-by-side speaker-labeled subtitles', () => {
  const speakers = new Map<string, Speaker>([
    [
      'spk-1',
      {
        id: 'spk-1',
        label: 'Speaker 1',
        detectedProfile: 'Male',
        activeProfile: 'Male',
        confidence: 0.94,
        segmentCount: 1,
        color: '#5B8DEF',
      },
    ],
  ]);
  const segs = [makeSegment()];
  const srt = buildSrtContent(segs, speakers, 'side_by_side');
  assert.match(srt, /00:00:02,000 --> 00:00:06,000/);
  assert.match(srt, /Speaker 1 \[Male\]: Mira ese parque soleado\./);
  assert.match(srt, /\(Look at that sunny park\.\)/);

  const vtt = buildVttContent(segs, speakers, 'translated');
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.match(vtt, /00:00:02\.000 --> 00:00:06\.000/);
});

test('findActiveSegments returns overlapping segments at playhead time', () => {
  const a = makeSegment({ id: 'a', startSec: 0, endSec: 3 });
  const b = makeSegment({ id: 'b', startSec: 2.5, endSec: 5 });
  assert.deepEqual(
    findActiveSegments([a, b], 2.75).map((s) => s.id),
    ['a', 'b']
  );
  assert.deepEqual(findActiveSegments([a, b], 6), []);
});
