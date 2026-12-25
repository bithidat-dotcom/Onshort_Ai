export type VoiceProfile = 'Male' | 'Female' | 'Child' | 'Animal';

export type SegmentKind = 'speech' | 'animal_sound' | 'sfx_ambience';

export type AudioViewMode = 'original' | 'dub' | 'side_by_side';

export type MixMode = 'duck_original' | 'replace_dialogue';

export type AnimalDubMode = 'preserve_sounds' | 'stylized_dub';

export interface VoicePreset {
  profile: VoiceProfile;
  geminiVoice: string;
  label: string;
  description: string;
  defaultStyle: string;
  color: string;
  trackBg: string;
  rateMultiplier: number;
  pitchNote: string;
}

export interface TargetLanguage {
  code: string;
  bcp47: string;
  name: string;
  nativeName: string;
}

export interface Speaker {
  id: string;
  label: string;
  detectedProfile: VoiceProfile;
  activeProfile: VoiceProfile;
  customVoice?: string;
  customStyle?: string;
  voiceLocked?: boolean;
  confidence: number;
  segmentCount: number;
  color: string;
}

export interface DubSegment {
  id: string;
  chunkIndex: number;
  speakerId: string;
  kind: SegmentKind;
  startSec: number;
  endSec: number;
  originalText: string;
  translatedText: string;
  emotion: string;
  energy: 'calm' | 'moderate' | 'energetic';
  sourceLanguage?: string;
  soundLabel?: string;
  audioBase64?: string;
  audioMimeType?: string;
  audioCacheKey?: string;
  synthesizedDurationSec?: number;
  synthesizedProfile?: VoiceProfile;
  playbackRate?: number;
  rmsGain?: number;
  customRecorded?: boolean;
  recordedBy?: string;
  status: 'pending' | 'synthesizing' | 'ready' | 'preserved' | 'error';
  errorMessage?: string;
}

export interface ChunkPlan {
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface ChunkProgress {
  index: number;
  startSec: number;
  endSec: number;
  status: 'queued' | 'analyzing' | 'synthesizing' | 'ready' | 'error';
  error?: string;
}

export interface MixSettings {
  originalVolume: number; // 0..1
  dubVolume: number; // 0..1
  duckingLevel: number; // 0..0.4 (remaining original volume under dub speech)
  mixMode: MixMode;
  animalDubMode: AnimalDubMode;
  normalizeLoudness: boolean;
  syncRateFitting: boolean;
}

export interface ProjectSummary {
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  durationSec: number;
  isDemoSample: boolean;
  sourceLanguage: string;
}

export const VOICE_PRESETS: Record<VoiceProfile, VoicePreset> = {
  Male: {
    profile: 'Male',
    geminiVoice: 'Charon',
    label: 'Male',
    description: 'Adult male voice with grounded resonance and natural pacing',
    defaultStyle: 'Natural adult male voice, clear conversational broadcast quality, matching original pacing and emotion',
    color: '#5B8DEF',
    trackBg: 'rgba(91, 141, 239, 0.20)',
    rateMultiplier: 1.0,
    pitchNote: 'Baritone / natural',
  },
  Female: {
    profile: 'Female',
    geminiVoice: 'Kore',
    label: 'Female',
    description: 'Adult female voice preserving warmth, inflection, and emotion',
    defaultStyle: 'Natural adult female voice, expressive warm studio delivery, matching original pacing and emotion',
    color: '#D96E8E',
    trackBg: 'rgba(217, 110, 142, 0.20)',
    rateMultiplier: 1.0,
    pitchNote: 'Alto-mezzo / natural',
  },
  Child: {
    profile: 'Child',
    geminiVoice: 'Zephyr',
    label: 'Child',
    description: 'Youthful, bright pitch and lively cadence for kids and teens',
    defaultStyle: 'Youthful, bright young child voice around age 8, playful curious energy and lighter cadence',
    color: '#3EB49B',
    trackBg: 'rgba(62, 180, 155, 0.20)',
    rateMultiplier: 1.06,
    pitchNote: 'Youthful / bright',
  },
  Animal: {
    profile: 'Animal',
    geminiVoice: 'Puck',
    label: 'Animal',
    description: 'Expressive pet/wildlife cues or stylized talking-character dub',
    defaultStyle: 'Playful animated pet character voice, lively expressive inflections and short energetic bursts',
    color: '#E89A3C',
    trackBg: 'rgba(232, 154, 60, 0.22)',
    rateMultiplier: 1.08,
    pitchNote: 'Stylized / expressive',
  },
};

export const TARGET_LANGUAGES: TargetLanguage[] = [
  { code: 'es', bcp47: 'es-ES', name: 'Spanish', nativeName: 'Español' },
  { code: 'fr', bcp47: 'fr-FR', name: 'French', nativeName: 'Français' },
  { code: 'de', bcp47: 'de-DE', name: 'German', nativeName: 'Deutsch' },
  { code: 'ja', bcp47: 'ja-JP', name: 'Japanese', nativeName: '日本語' },
  { code: 'ko', bcp47: 'ko-KR', name: 'Korean', nativeName: '한국어' },
  { code: 'zh', bcp47: 'cmn-CN', name: 'Mandarin', nativeName: '中文' },
  { code: 'hi', bcp47: 'hi-IN', name: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'bn', bcp47: 'bn-BD', name: 'Bengali', nativeName: 'বাংলা' },
  { code: 'pt', bcp47: 'pt-BR', name: 'Portuguese', nativeName: 'Português' },
  { code: 'it', bcp47: 'it-IT', name: 'Italian', nativeName: 'Italiano' },
  { code: 'ar', bcp47: 'ar-XA', name: 'Arabic', nativeName: 'العربية' },
  { code: 'en', bcp47: 'en-US', name: 'English', nativeName: 'English' },
];

export const ALTERNATE_GEMINI_VOICES: Array<{ id: string; label: string; hint: string }> = [
  { id: 'Charon', label: 'Charon', hint: 'Warm adult male' },
  { id: 'Fenrir', label: 'Fenrir', hint: 'Deep energetic male' },
  { id: 'Kore', label: 'Kore', hint: 'Clear adult female' },
  { id: 'Zephyr', label: 'Zephyr', hint: 'Light youthful voice' },
  { id: 'Puck', label: 'Puck', hint: 'Playful expressive voice' },
];

export const DEFAULT_MIX_SETTINGS: MixSettings = {
  originalVolume: 1.0,
  dubVolume: 1.0,
  duckingLevel: 0.16,
  mixMode: 'duck_original',
  animalDubMode: 'preserve_sounds',
  normalizeLoudness: true,
  syncRateFitting: true,
};
