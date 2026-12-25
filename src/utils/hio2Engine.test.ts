import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HIO2_ENGINE_NAME,
  HIO2_WINDOW_SEC,
  findHio2WindowForTime,
  mergeHio2Segments,
  planHio2Windows,
  selectFastLanguageWave,
  shouldPrefetchNextHio2Window,
} from './hio2Engine';
import { TARGET_LANGUAGES, type DubSegment } from '../types/dubbing';

test('planHio2Windows chunks large films into 25-minute windows with 23-minute triggers', () => {
  assert.equal(HIO2_ENGINE_NAME, 'Hio-2');
  assert.equal(HIO2_WINDOW_SEC, 1500);

  // 70-minute film = 4200s -> 3 windows: [0..1500], [1500..3000], [3000..4200]
  const windows = planHio2Windows(4200);
  assert.equal(windows.length, 3);
  assert.deepEqual(windows[0], {
    windowIndex: 0,
    startSec: 0,
    endSec: 1500,
    triggerAtSec: 1380, // 23:00!
  });
  assert.deepEqual(windows[1], {
    windowIndex: 1,
    startSec: 1500,
    endSec: 3000,
    triggerAtSec: 2880, // 48:00 (23m into second 25m window)
  });
  assert.deepEqual(windows[2], {
    windowIndex: 2,
    startSec: 3000,
    endSec: 4200,
    triggerAtSec: 4200,
  });
});

test('shouldPrefetchNextHio2Window fires exactly at 23m into the 25m window and avoids duplicate flights', () => {
  // Before 23:00 (e.g. 20:00 = 1200s) -> does not trigger yet
  const tooEarly = shouldPrefetchNextHio2Window({
    playheadSec: 1200,
    preparedUntilSec: 1500,
    totalDurationSec: 4200,
    inFlightWindowIndex: null,
  });
  assert.equal(tooEarly, null);

  // At 23:00 (1380s) -> triggers window 1 (1500..3000)
  const at23Min = shouldPrefetchNextHio2Window({
    playheadSec: 1380,
    preparedUntilSec: 1500,
    totalDurationSec: 4200,
    inFlightWindowIndex: null,
  });
  assert.ok(at23Min);
  assert.equal(at23Min.windowIndex, 1);
  assert.equal(at23Min.startSec, 1500);
  assert.equal(at23Min.endSec, 3000);

  // If already in flight -> returns null
  const inFlight = shouldPrefetchNextHio2Window({
    playheadSec: 1410,
    preparedUntilSec: 1500,
    totalDurationSec: 4200,
    inFlightWindowIndex: 1,
  });
  assert.equal(inFlight, null);
});

test('findHio2WindowForTime resolves seek jumps into later 25-minute windows', () => {
  const win = findHio2WindowForTime(3100, 4200);
  assert.equal(win.windowIndex, 2);
  assert.equal(win.startSec, 3000);
  assert.equal(win.endSec, 4200);
});

test('mergeHio2Segments merges new window chronologically and preserves customRecorded user voices', () => {
  const customSeg: DubSegment = {
    id: 'w0-s1',
    chunkIndex: 0,
    speakerId: 'spk-1',
    kind: 'speech',
    startSec: 2,
    endSec: 5,
    originalText: 'Hello',
    translatedText: 'Hola',
    emotion: 'happy',
    energy: 'moderate',
    customRecorded: true,
    recordedBy: 'Creator',
    audioBase64: 'CUSTOM_WAV',
    status: 'ready',
  };
  const overwrittenAttempt: DubSegment = {
    ...customSeg,
    customRecorded: false,
    audioBase64: 'AI_WAV',
  };
  const nextWinSeg: DubSegment = {
    id: 'w1-s1',
    chunkIndex: 1,
    speakerId: 'spk-1',
    kind: 'speech',
    startSec: 1502,
    endSec: 1506,
    originalText: 'Next part',
    translatedText: 'Siguiente parte',
    emotion: 'calm',
    energy: 'moderate',
    status: 'ready',
  };

  const merged = mergeHio2Segments([customSeg], [overwrittenAttempt, nextWinSeg]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].audioBase64, 'CUSTOM_WAV');
  assert.equal(merged[1].startSec, 1502);
});

test('selectFastLanguageWave excludes primary language and keeps full language list ready', () => {
  const wave = selectFastLanguageWave('es', TARGET_LANGUAGES);
  assert.equal(wave.length, TARGET_LANGUAGES.length - 1);
  assert.equal(wave.some((l) => l.code === 'es'), false);
  assert.equal(wave[0].code, 'en');
});
