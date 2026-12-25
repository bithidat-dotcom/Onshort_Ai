import type { DubSegment, TargetLanguage } from '../types/dubbing';

export const HIO2_ENGINE_NAME = 'Hio-2';
export const HIO2_WINDOW_SEC = 25 * 60; // 1500s = 25 minutes
export const HIO2_LOOKAHEAD_OFFSET_SEC = 2 * 60; // Trigger next 25m window at 23:00 (2m remaining)
export const HIO2_PARALLEL_SYNTH_WORKERS = 6;

export interface Hio2WindowPlan {
  windowIndex: number;
  startSec: number;
  endSec: number;
  triggerAtSec: number;
}

export type Hio2Phase =
  | 'idle'
  | 'window_dubbing'
  | 'ready_playing'
  | 'prefetching_next_window'
  | 'multi_lang_sync'
  | 'complete';

export interface Hio2AgentStatus {
  engineName: typeof HIO2_ENGINE_NAME;
  phase: Hio2Phase;
  activeWindowIndex: number;
  totalWindows: number;
  preparedUntilSec: number;
  readyLanguages: string[];
  activeLabel: string;
}

/**
 * Splits any video/film into 25-minute (1500s) processing windows.
 * When a window ends before totalDurationSec, lookahead triggers 2 minutes early (at 23:00 of the window).
 */
export function planHio2Windows(
  durationSec: number,
  windowSec = HIO2_WINDOW_SEC,
  lookaheadOffsetSec = HIO2_LOOKAHEAD_OFFSET_SEC
): Hio2WindowPlan[] {
  const safeDur = Math.max(1, Number.isFinite(durationSec) ? durationSec : 20);
  const safeWin = Math.max(10, Number.isFinite(windowSec) ? windowSec : HIO2_WINDOW_SEC);
  const safeOffset = Math.max(1, Math.min(safeWin * 0.5, lookaheadOffsetSec));

  const windows: Hio2WindowPlan[] = [];
  let cursor = 0;
  let index = 0;
  while (cursor < safeDur - 0.05) {
    const startSec = Number(cursor.toFixed(2));
    const endSec = Number(Math.min(safeDur, cursor + safeWin).toFixed(2));
    const hasMoreAfter = endSec < safeDur - 0.25;
    const triggerAtSec = hasMoreAfter
      ? Number(Math.max(startSec, endSec - safeOffset).toFixed(2))
      : endSec;
    windows.push({
      windowIndex: index,
      startSec,
      endSec,
      triggerAtSec,
    });
    cursor = endSec;
    index += 1;
  }
  return windows;
}

/**
 * Finds the 25-minute window that contains a given playhead position.
 */
export function findHio2WindowForTime(
  timeSec: number,
  totalDurationSec: number,
  windowSec = HIO2_WINDOW_SEC
): Hio2WindowPlan {
  const windows = planHio2Windows(totalDurationSec, windowSec);
  const clamped = Math.max(0, Math.min(Math.max(0.1, totalDurationSec - 0.01), timeSec));
  for (const w of windows) {
    if (clamped >= w.startSec && clamped < w.endSec) return w;
  }
  return windows[windows.length - 1];
}

/**
 * Lookahead Prefetch Trigger (Hio-2):
 * Fires when user approaches minute 23 of any 25-minute window (playhead >= preparedUntilSec - 120s)
 * and un-dubbed film duration remains beyond preparedUntilSec.
 */
export function shouldPrefetchNextHio2Window(params: {
  playheadSec: number;
  preparedUntilSec: number;
  totalDurationSec: number;
  inFlightWindowIndex: number | null;
  windowSec?: number;
  lookaheadOffsetSec?: number;
}): Hio2WindowPlan | null {
  const {
    playheadSec,
    preparedUntilSec,
    totalDurationSec,
    inFlightWindowIndex,
    windowSec = HIO2_WINDOW_SEC,
    lookaheadOffsetSec = HIO2_LOOKAHEAD_OFFSET_SEC,
  } = params;

  if (inFlightWindowIndex !== null) return null;
  if (totalDurationSec <= 0 || preparedUntilSec >= totalDurationSec - 0.5) return null;

  const triggerThreshold = Math.max(0, preparedUntilSec - lookaheadOffsetSec);
  if (playheadSec < triggerThreshold) return null;

  const windows = planHio2Windows(totalDurationSec, windowSec, lookaheadOffsetSec);
  const next = windows.find((w) => w.startSec >= preparedUntilSec - 0.5);
  return next || null;
}

/**
 * Merges newly processed 25-minute window segments cleanly into the existing timeline
 * without overwriting user custom-recorded voice parts.
 */
export function mergeHio2Segments(
  existing: DubSegment[],
  incoming: DubSegment[]
): DubSegment[] {
  const byId = new Map<string, DubSegment>();
  for (const seg of existing) {
    byId.set(seg.id, seg);
  }
  for (const seg of incoming) {
    const prev = byId.get(seg.id);
    if (prev?.customRecorded) {
      byId.set(seg.id, prev);
    } else {
      byId.set(seg.id, seg);
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.startSec - b.startSec);
}

/**
 * Prioritizes remaining target languages so Hio-2 pre-dubs every language for instant switching.
 */
export function selectFastLanguageWave(
  primaryLangCode: string,
  allLangs: TargetLanguage[]
): TargetLanguage[] {
  const priorityOrder = ['en', 'bn', 'hi', 'es', 'fr', 'de', 'ja', 'ko', 'zh', 'pt', 'it', 'ar'];
  const remaining = allLangs.filter((l) => l.code !== primaryLangCode);
  return remaining.sort((a, b) => {
    const ia = priorityOrder.indexOf(a.code);
    const ib = priorityOrder.indexOf(b.code);
    const rankA = ia === -1 ? 999 : ia;
    const rankB = ib === -1 ? 999 : ib;
    return rankA - rankB;
  });
}
