import type { DubSegment, Speaker, VoiceProfile } from '../types/dubbing';
import { computePlaybackRate } from './dubbingLogic';

const MALE_VOICE_POOL = ['Charon', 'Fenrir'] as const;
const FEMALE_VOICE_POOL = ['Kore', 'Zephyr'] as const;
const CHILD_VOICE_POOL = ['Zephyr', 'Puck'] as const;
const ANIMAL_VOICE_POOL = ['Puck'] as const;

export interface RawDetectedSpeaker {
  id: string;
  label: string;
  profile: VoiceProfile;
  confidence?: number;
  suggestedVoice?: string;
}

const VALID_VOICES = new Set(['Charon', 'Fenrir', 'Kore', 'Zephyr', 'Puck']);

export function canonicalSpeakerId(rawId: string): string {
  const cleaned = String(rawId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'spk-1';
}

/**
 * Automatically assigns distinct Gemini TTS voices per character AND keeps every
 * speaker's voice strictly LOCKED across chunks and sessions so one character
 * never switches voice mid-video.
 */
export function assignDistinctCharacterVoices(
  rawSpeakers: RawDetectedSpeaker[],
  existingSpeakers: Speaker[] = []
): Speaker[] {
  const usedCounts: Record<VoiceProfile, number> = {
    Male: 0,
    Female: 0,
    Child: 0,
    Animal: 0,
  };

  const merged = new Map<string, Speaker>();
  const canonicalToKey = new Map<string, string>();
  for (const s of existingSpeakers) {
    const lockedVoice =
      s.customVoice && VALID_VOICES.has(s.customVoice)
        ? s.customVoice
        : s.activeProfile === 'Male'
        ? 'Charon'
        : s.activeProfile === 'Female'
        ? 'Kore'
        : s.activeProfile === 'Child'
        ? 'Zephyr'
        : 'Puck';
    const normalized: Speaker = {
      ...s,
      customVoice: lockedVoice,
      voiceLocked: true,
    };
    merged.set(s.id, normalized);
    canonicalToKey.set(canonicalSpeakerId(s.id), s.id);
    usedCounts[s.activeProfile] = (usedCounts[s.activeProfile] || 0) + 1;
  }

  for (const raw of rawSpeakers) {
    const canon = canonicalSpeakerId(raw.id);
    const existingId = merged.has(raw.id) ? raw.id : canonicalToKey.get(canon);
    if (existingId && merged.has(existingId)) {
      // Preserve the character's locked voice & profile unconditionally!
      continue;
    }

    const profile: VoiceProfile = ['Male', 'Female', 'Child', 'Animal'].includes(raw.profile)
      ? raw.profile
      : 'Male';

    let chosenVoice: string;
    if (raw.suggestedVoice && VALID_VOICES.has(raw.suggestedVoice)) {
      chosenVoice = raw.suggestedVoice;
    } else if (profile === 'Male') {
      chosenVoice = MALE_VOICE_POOL[usedCounts.Male % MALE_VOICE_POOL.length];
    } else if (profile === 'Female') {
      chosenVoice = FEMALE_VOICE_POOL[usedCounts.Female % FEMALE_VOICE_POOL.length];
    } else if (profile === 'Child') {
      chosenVoice = CHILD_VOICE_POOL[usedCounts.Child % CHILD_VOICE_POOL.length];
    } else {
      chosenVoice = ANIMAL_VOICE_POOL[usedCounts.Animal % ANIMAL_VOICE_POOL.length];
    }

    usedCounts[profile] = (usedCounts[profile] || 0) + 1;

    const color =
      profile === 'Male'
        ? chosenVoice === 'Fenrir'
          ? '#6EA8FE'
          : '#5B8DEF'
        : profile === 'Female'
        ? '#D96E8E'
        : profile === 'Child'
        ? '#3EB49B'
        : '#E89A3C';

    const finalId = raw.id || canon;
    merged.set(finalId, {
      id: finalId,
      label: raw.label || `Character ${merged.size + 1}`,
      detectedProfile: profile,
      activeProfile: profile,
      customVoice: chosenVoice,
      voiceLocked: true,
      confidence: Number.isFinite(raw.confidence) ? Number(raw.confidence) : 0.9,
      segmentCount: 0,
      color,
    });
    canonicalToKey.set(canon, finalId);
  }

  return Array.from(merged.values());
}

/**
 * Locks a character permanently to a chosen voice preset.
 */
export function lockSpeakerVoice(
  speakers: Speaker[],
  speakerId: string,
  voice: string,
  profileOverride?: VoiceProfile
): Speaker[] {
  const safeVoice = VALID_VOICES.has(voice) ? voice : 'Charon';
  return speakers.map((spk) => {
    if (spk.id !== speakerId) return spk;
    const nextProfile = profileOverride ?? spk.activeProfile;
    return {
      ...spk,
      activeProfile: nextProfile,
      customVoice: safeVoice,
      voiceLocked: true,
    };
  });
}

/**
 * Auto-Fix Dub Engine:
 * - Resolves overlapping speech intervals so two voices never collide awkwardly
 * - Extends short lines gracefully into silent gaps when TTS is longer
 * - Recomputes calibrated lip-sync playbackRate and safe RMS loudness bounds
 */
export function autoFixDubTimeline(
  segments: DubSegment[],
  totalDurationSec = 3600
): { segments: DubSegment[]; fixedCount: number } {
  if (segments.length === 0) return { segments: [], fixedCount: 0 };

  const ordered = [...segments]
    .map((s) => ({ ...s }))
    .sort((a, b) => a.startSec - b.startSec);

  const safeMaxDur = Math.max(2, Number.isFinite(totalDurationSec) ? totalDurationSec : 3600);
  let fixedCount = 0;

  const speechIndices = ordered
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => s.kind !== 'sfx_ambience');

  for (let p = 0; p < speechIndices.length; p += 1) {
    const { idx } = speechIndices[p];
    const seg = ordered[idx];
    const nextSpeechStart =
      p + 1 < speechIndices.length
        ? ordered[speechIndices[p + 1].idx].startSec - 0.06
        : safeMaxDur;

    let start = Math.max(0, Math.min(safeMaxDur - 0.4, seg.startSec));
    let end = Math.max(start + 0.4, Math.min(safeMaxDur, seg.endSec));

    // Resolve overlap with previous dialogue line
    if (p > 0) {
      const prev = ordered[speechIndices[p - 1].idx];
      if (start < prev.endSec + 0.04) {
        const shiftedStart = Math.min(nextSpeechStart - 0.4, prev.endSec + 0.04);
        if (Math.abs(shiftedStart - start) > 0.02) {
          start = Number(shiftedStart.toFixed(2));
          if (end < start + 0.4) {
            end = Number(Math.min(safeMaxDur, start + Math.max(0.45, seg.endSec - seg.startSec)).toFixed(2));
          }
          fixedCount += 1;
        }
      }
    }

    // Clamp into gap before next speaker if overlapping next dialogue start
    if (p + 1 < speechIndices.length && end > nextSpeechStart && nextSpeechStart > start + 0.4) {
      end = Number(nextSpeechStart.toFixed(2));
      fixedCount += 1;
    }

    // If synthesized/recorded audio needs slack and there is silent room after end, expand cleanly
    const availSlackEnd = p + 1 < speechIndices.length ? nextSpeechStart : safeMaxDur;
    if (seg.synthesizedDurationSec && seg.synthesizedDurationSec > end - start + 0.25) {
      const desiredEnd = Math.min(availSlackEnd, start + seg.synthesizedDurationSec * 0.96);
      if (desiredEnd > end + 0.15) {
        end = Number(desiredEnd.toFixed(2));
        fixedCount += 1;
      }
    }

    const windowSec = Math.max(0.4, end - start);
    const nextRate = seg.synthesizedDurationSec
      ? computePlaybackRate(seg.synthesizedDurationSec, windowSec, true)
      : seg.playbackRate ?? 1.0;

    if (
      Math.abs((seg.playbackRate ?? 1.0) - nextRate) >= 0.03 ||
      Math.abs(seg.startSec - start) >= 0.02 ||
      Math.abs(seg.endSec - end) >= 0.02
    ) {
      fixedCount += 1;
    }

    const clampedRms =
      typeof seg.rmsGain === 'number' && Number.isFinite(seg.rmsGain)
        ? Number(Math.max(0.55, Math.min(1.85, seg.rmsGain)).toFixed(3))
        : 1.0;

    ordered[idx] = {
      ...seg,
      startSec: Number(start.toFixed(2)),
      endSec: Number(end.toFixed(2)),
      playbackRate: nextRate,
      rmsGain: clampedRms,
    };
  }

  return { segments: ordered, fixedCount };
}

/**
 * Bounded async concurrency runner for fast parallel TTS dubbing without rate-limit floods.
 */
export async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  const maxWorkers = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;
  const runners = Array.from({ length: maxWorkers }, async () => {
    while (cursor < items.length) {
      const current = cursor;
      cursor += 1;
      await worker(items[current], current);
    }
  });
  await Promise.all(runners);
}

export function normalizeRecommendedSfx(raw: unknown): string {
  const allowed = new Set([
    'none',
    'rain_city',
    'ocean_breeze',
    'wind_open',
    'forest_birds',
    'cafe_room',
    'night_city',
  ]);
  const cleaned = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return allowed.has(cleaned) ? cleaned : 'none';
}
