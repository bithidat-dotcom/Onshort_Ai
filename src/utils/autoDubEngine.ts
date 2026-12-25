import type { Speaker, VoiceProfile } from '../types/dubbing';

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

/**
 * Automatically assigns distinct Gemini TTS voices per character so multiple
 * speakers sharing the same profile (e.g., two different men or women) sound
 * distinct without requiring any manual voice picker from the user.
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
  for (const s of existingSpeakers) {
    merged.set(s.id, s);
    usedCounts[s.activeProfile] = (usedCounts[s.activeProfile] || 0) + 1;
  }

  for (const raw of rawSpeakers) {
    if (merged.has(raw.id)) continue;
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

    merged.set(raw.id, {
      id: raw.id,
      label: raw.label || `Character ${merged.size + 1}`,
      detectedProfile: profile,
      activeProfile: profile,
      customVoice: chosenVoice,
      confidence: Number.isFinite(raw.confidence) ? Number(raw.confidence) : 0.9,
      segmentCount: 0,
      color,
    });
  }

  return Array.from(merged.values());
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
