/**
 * Pure helpers for the Onshort Protected Frame-by-Frame & Separate-Audio Video Engine.
 */

export const MAX_VAULT_FRAMES = 1800;

export interface FrameEnginePlan {
  fps: number;
  expectedFrames: number;
  maxWidth: number;
  jpegQuality: number;
}

/**
 * Picks an adaptive extraction FPS and width so uploads process quickly inside the app
 * while maintaining smooth frame-by-frame playback and privacy.
 */
export function planFrameExtraction(durationSec: number, aspectRatio: '16:9' | '9:16'): FrameEnginePlan {
  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 10;
  let fps = 12;
  if (safeDuration > 180) {
    fps = 3;
  } else if (safeDuration > 90) {
    fps = 6;
  } else if (safeDuration > 45) {
    fps = 8;
  } else if (safeDuration > 20) {
    fps = 10;
  }

  // Cap total frames cleanly for storage & processing speed.
  if (safeDuration * fps > MAX_VAULT_FRAMES) {
    fps = Math.max(1, Math.floor((MAX_VAULT_FRAMES / safeDuration) * 10) / 10);
  }

  const expectedFrames = Math.max(1, Math.min(MAX_VAULT_FRAMES, Math.ceil(safeDuration * fps)));
  const maxWidth = aspectRatio === '9:16' ? 540 : 720;
  const jpegQuality = safeDuration > 60 ? 7 : 5; // ffmpeg -q:v scale (lower = sharper)

  return { fps, expectedFrames, maxWidth, jpegQuality };
}

/**
 * Maps a media playback timestamp (in seconds) to a valid 1-based frame index.
 */
export function resolveFrameIndex(timeSec: number, fps: number, totalFrames: number): number {
  if (!Number.isFinite(totalFrames) || totalFrames <= 0) return 1;
  if (!Number.isFinite(timeSec) || timeSec <= 0) return 1;
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 10;
  const idx = Math.floor(timeSec * safeFps) + 1;
  return Math.max(1, Math.min(totalFrames, idx));
}

/**
 * Returns the upcoming 1-based frame indices to prefetch smoothly ahead of the playhead.
 */
export function computePrefetchWindow(
  currentFrame: number,
  totalFrames: number,
  lookahead = 12
): number[] {
  if (totalFrames <= 0) return [];
  const start = Math.max(1, Math.min(totalFrames, Math.floor(currentFrame)));
  const end = Math.min(totalFrames, start + Math.max(0, lookahead));
  const indices: number[] = [];
  for (let i = start; i <= end; i += 1) {
    indices.push(i);
  }
  return indices;
}

/**
 * Formats a 1-based frame number into the canonical vault filename (e.g. f_00042.jpg).
 */
export function formatFrameFileName(frameIndex: number): string {
  const safe = Math.max(1, Math.floor(frameIndex));
  return `f_${String(safe).padStart(5, '0')}.jpg`;
}

/**
 * Computes sector-by-sector engine readiness summary for UI status display.
 */
export interface EngineSectorInfo {
  id: 'upload' | 'audio' | 'frames' | 'protect';
  label: string;
  done: boolean;
}

export function buildEngineSectors(flags: {
  uploaded: boolean;
  audioSeparated: boolean;
  framesExtracted: boolean;
  protectedReady: boolean;
}): EngineSectorInfo[] {
  return [
    { id: 'upload', label: 'Vault Upload', done: flags.uploaded },
    { id: 'audio', label: 'Separate Audio', done: flags.audioSeparated },
    { id: 'frames', label: 'Frame-by-Frame', done: flags.framesExtracted },
    { id: 'protect', label: 'Anti-Download Shield', done: flags.protectedReady },
  ];
}
