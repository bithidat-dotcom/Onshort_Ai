import type {
  ChunkPlan,
  DubSegment,
  MixSettings,
  Speaker,
  VoiceProfile,
} from '../types/dubbing';

export const ALLOWED_VIDEO_EXTENSIONS = [
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.avi',
  '.flv',
  '.wmv',
  '.m4v',
  '.3gp',
  '.ts',
  '.mts',
  '.m2ts',
  '.mpg',
  '.mpeg',
  '.ogv',
] as const;

export const ALLOWED_VIDEO_MIME_PREFIXES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'video/mkv',
  'video/x-m4v',
  'video/x-msvideo',
  'video/avi',
  'video/x-flv',
  'video/x-ms-wmv',
  'video/mp2t',
  'video/3gpp',
  'video/mpeg',
  'video/ogg',
] as const;

export function validateVideoFile(file: {
  name: string;
  size: number;
  type?: string;
}): { valid: boolean; error?: string } {
  const maxBytes = 500 * 1024 * 1024; // 500 MB client-side guard
  if (!file.name) {
    return { valid: false, error: 'Please select a valid video file.' };
  }
  if (file.size <= 0) {
    return { valid: false, error: 'The selected file appears to be empty.' };
  }
  if (file.size > maxBytes) {
    return { valid: false, error: 'Video exceeds the 500 MB limit. Please trim or compress the clip first.' };
  }

  const lower = file.name.toLowerCase();
  const hasValidExt = ALLOWED_VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext));
  const mime = (file.type || '').toLowerCase();
  const hasValidMime = mime
    ? ALLOWED_VIDEO_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))
    : false;

  if (!hasValidExt && !hasValidMime) {
    return {
      valid: false,
      error:
        'Unsupported format. Select MP4, MKV, MOV, AVI, WebM, FLV, WMV, TS, M4V, 3GP, or MPEG.',
    };
  }

  return { valid: true };
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const totalTenths = Math.floor(seconds * 10);
  const tenths = totalTenths % 10;
  const totalSecs = Math.floor(totalTenths / 10);
  const secs = totalSecs % 60;
  const totalMins = Math.floor(totalSecs / 60);
  const mins = totalMins % 60;
  const hrs = Math.floor(totalMins / 60);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad2(mins)}:${pad2(secs)}.${tenths}`;
  }
  return `${pad2(mins)}:${pad2(secs)}.${tenths}`;
}

export function formatSrtTime(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalSecs = Math.floor(totalMs / 1000);
  const secs = totalSecs % 60;
  const totalMins = Math.floor(totalSecs / 60);
  const mins = totalMins % 60;
  const hrs = Math.floor(totalMins / 60);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)},${pad3(ms)}`;
}

export function formatVttTime(seconds: number): string {
  return formatSrtTime(seconds).replace(',', '.');
}

/**
 * Plans progressive chunks so the very first chunk is short (~18s) for fast
 * streaming startup, while subsequent chunks are larger (~28s) for throughput.
 */
export function planAudioChunks(
  totalDurationSec: number,
  firstChunkSec = 18,
  nextChunkSec = 28
): ChunkPlan[] {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0) {
    return [];
  }
  const chunks: ChunkPlan[] = [];
  let cursor = 0;
  let index = 0;

  while (cursor < totalDurationSec - 0.15) {
    const targetLen = index === 0 ? firstChunkSec : nextChunkSec;
    const end = Math.min(totalDurationSec, cursor + targetLen);
    // Avoid creating a tiny trailing stub chunk under 3 seconds
    const remaining = totalDurationSec - end;
    const finalEnd = remaining > 0 && remaining < 3 ? totalDurationSec : end;

    chunks.push({
      index,
      startSec: Number(cursor.toFixed(3)),
      endSec: Number(finalEnd.toFixed(3)),
      durationSec: Number((finalEnd - cursor).toFixed(3)),
    });

    cursor = finalEnd;
    index += 1;
  }

  return chunks;
}

/**
 * Determines whether a segment should produce synthesized dub audio
 * under the current animal dubbing mode.
 */
export function shouldSynthesizeSegment(
  segment: Pick<DubSegment, 'kind'>,
  animalDubMode: MixSettings['animalDubMode']
): boolean {
  if (segment.kind === 'speech') return true;
  if (segment.kind === 'animal_sound') {
    return animalDubMode === 'stylized_dub';
  }
  return false;
}

/**
 * Computes smooth ducking gain for the original audio track at a given time.
 * Preserves non-speech animal sounds & ambience unless stylized animal dub is active.
 */
export function computeDuckingGain(
  currentTimeSec: number,
  segments: DubSegment[],
  mix: MixSettings,
  rampSec = 0.22
): number {
  const baseGain = Math.max(0, Math.min(1, mix.originalVolume));
  const floorFactor =
    mix.mixMode === 'replace_dialogue'
      ? Math.min(mix.duckingLevel, 0.04)
      : Math.max(0, Math.min(1, mix.duckingLevel));

  let maxDuckStrength = 0;

  for (const seg of segments) {
    if (!shouldSynthesizeSegment(seg, mix.animalDubMode)) {
      continue;
    }
    const start = seg.startSec;
    const end = seg.endSec;

    if (currentTimeSec >= start && currentTimeSec <= end) {
      maxDuckStrength = 1;
      break;
    }

    if (currentTimeSec >= start - rampSec && currentTimeSec < start) {
      const strength = 1 - (start - currentTimeSec) / rampSec;
      if (strength > maxDuckStrength) maxDuckStrength = strength;
    } else if (currentTimeSec > end && currentTimeSec <= end + rampSec) {
      const strength = 1 - (currentTimeSec - end) / rampSec;
      if (strength > maxDuckStrength) maxDuckStrength = strength;
    }
  }

  const multiplier = 1 - maxDuckStrength * (1 - floorFactor);
  return Number((baseGain * multiplier).toFixed(4));
}

/**
 * Calculates a gentle playback rate so translated TTS aligns cleanly
 * with the original mouth/scene window without sounding chipmunked or sluggish.
 */
export function computePlaybackRate(
  synthesizedDurationSec: number,
  targetWindowSec: number,
  enabled = true
): number {
  if (!enabled) return 1.0;
  if (
    !Number.isFinite(synthesizedDurationSec) ||
    !Number.isFinite(targetWindowSec) ||
    synthesizedDurationSec <= 0 ||
    targetWindowSec <= 0
  ) {
    return 1.0;
  }
  const raw = synthesizedDurationSec / targetWindowSec;
  if (Math.abs(raw - 1) < 0.04) return 1.0;
  return Number(Math.max(0.85, Math.min(1.32, raw)).toFixed(3));
}

/**
 * Computes gain needed to bring an RMS level toward a consistent broadcast target,
 * clamped safely to prevent clipping or boosting silence.
 */
export function computeRmsGain(rms: number, targetRms = 0.14): number {
  if (!Number.isFinite(rms) || rms < 0.008) return 1.0;
  const gain = targetRms / rms;
  return Number(Math.max(0.5, Math.min(1.9, gain)).toFixed(3));
}

export function buildSrtContent(
  segments: DubSegment[],
  speakersById: Map<string, Speaker>,
  mode: 'original' | 'translated' | 'side_by_side'
): string {
  const cues = segments
    .filter((s) => s.kind !== 'sfx_ambience')
    .sort((a, b) => a.startSec - b.startSec);

  return cues
    .map((seg, idx) => {
      const speaker = speakersById.get(seg.speakerId);
      const label = speaker ? `${speaker.label} [${speaker.activeProfile}]` : 'Speaker';
      const orig = seg.originalText.trim();
      const trans = seg.translatedText.trim();

      let body = '';
      if (mode === 'original') {
        body = `${label}: ${orig}`;
      } else if (mode === 'translated') {
        body = `${label}: ${trans || orig}`;
      } else {
        body = `${label}: ${trans || orig}\n(${orig})`;
      }

      return `${idx + 1}\n${formatSrtTime(seg.startSec)} --> ${formatSrtTime(seg.endSec)}\n${body}\n`;
    })
    .join('\n');
}

export function buildVttContent(
  segments: DubSegment[],
  speakersById: Map<string, Speaker>,
  mode: 'original' | 'translated' | 'side_by_side'
): string {
  const srt = buildSrtContent(segments, speakersById, mode).replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2'
  );
  return `WEBVTT\n\n${srt}`;
}

export function findActiveSegments(
  segments: DubSegment[],
  currentTimeSec: number
): DubSegment[] {
  return segments.filter(
    (seg) => currentTimeSec >= seg.startSec && currentTimeSec <= seg.endSec
  );
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function getProfileColor(profile: VoiceProfile): string {
  switch (profile) {
    case 'Male':
      return '#5B8DEF';
    case 'Female':
      return '#D96E8E';
    case 'Child':
      return '#3EB49B';
    case 'Animal':
      return '#E89A3C';
  }
}

export function isValidVoiceProfile(value: unknown): value is VoiceProfile {
  return value === 'Male' || value === 'Female' || value === 'Child' || value === 'Animal';
}
