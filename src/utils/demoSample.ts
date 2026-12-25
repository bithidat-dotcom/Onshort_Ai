import type { DubSegment, Speaker } from '../types/dubbing';
import { computeWaveformPeaks } from './audioProcessor';

export const DEMO_POSTER_URL = '/src/assets/images/studio_sample_poster_1798102811390.jpg';
export const INTAKE_BANNER_URL = '/src/assets/images/studio_intake_banner_1798102812628.jpg';

export const DEMO_DURATION_SEC = 19.0;

export function createDemoSpeakers(): Speaker[] {
  return [
    {
      id: 'spk-dad',
      label: 'David (Father)',
      detectedProfile: 'Male',
      activeProfile: 'Male',
      confidence: 0.96,
      segmentCount: 1,
      color: '#5B8DEF',
    },
    {
      id: 'spk-mom',
      label: 'Elena (Mother)',
      detectedProfile: 'Female',
      activeProfile: 'Female',
      confidence: 0.95,
      segmentCount: 1,
      color: '#D96E8E',
    },
    {
      id: 'spk-kid',
      label: 'Maya (Child)',
      detectedProfile: 'Child',
      activeProfile: 'Child',
      confidence: 0.91,
      segmentCount: 1,
      color: '#3EB49B',
    },
    {
      id: 'spk-dog',
      label: 'Biscuit (Dog)',
      detectedProfile: 'Animal',
      activeProfile: 'Animal',
      confidence: 0.94,
      segmentCount: 1,
      color: '#E89A3C',
    },
  ];
}

export function createDemoSegments(): DubSegment[] {
  return [
    {
      id: 'demo-seg-1',
      chunkIndex: 0,
      speakerId: 'spk-dad',
      kind: 'speech',
      startSec: 0.8,
      endSec: 5.2,
      originalText: "Catching the last golden hour on this bench might be the best call we made all week.",
      translatedText: '',
      emotion: 'warm and relaxed',
      energy: 'calm',
      status: 'pending',
    },
    {
      id: 'demo-seg-2',
      chunkIndex: 0,
      speakerId: 'spk-mom',
      kind: 'speech',
      startSec: 5.7,
      endSec: 9.8,
      originalText: "I know, right? Look at the autumn leaves glowing—I don't want to head home yet.",
      translatedText: '',
      emotion: 'joyful and affectionate',
      energy: 'moderate',
      status: 'pending',
    },
    {
      id: 'demo-seg-3',
      chunkIndex: 0,
      speakerId: 'spk-kid',
      kind: 'speech',
      startSec: 10.3,
      endSec: 14.0,
      originalText: "Can we throw the tennis ball just one more time before dinner, please?",
      translatedText: '',
      emotion: 'excited and pleading',
      energy: 'energetic',
      status: 'pending',
    },
    {
      id: 'demo-seg-4',
      chunkIndex: 0,
      speakerId: 'spk-dog',
      kind: 'animal_sound',
      startSec: 14.5,
      endSec: 16.4,
      originalText: '[Playful bark, wagging tail]',
      translatedText: '',
      emotion: 'playful and eager',
      energy: 'energetic',
      soundLabel: 'Playful bark',
      status: 'preserved',
    },
    {
      id: 'demo-seg-5',
      chunkIndex: 0,
      speakerId: 'spk-dad',
      kind: 'sfx_ambience',
      startSec: 0.0,
      endSec: 19.0,
      originalText: '[Soft park breeze, distant footsteps, acoustic guitar ambience]',
      translatedText: '',
      emotion: 'ambient',
      energy: 'calm',
      soundLabel: 'Park ambience',
      status: 'preserved',
    },
  ];
}

/**
 * Generates a realistic gentle park-ambience + subtle dog-bark cue AudioBuffer
 * so the demo preview has real audio bed, ducking, and waveform peaks without external URLs.
 */
export async function buildDemoAmbientBuffer(): Promise<{
  buffer: AudioBuffer;
  peaks: number[];
}> {
  const sampleRate = 24000;
  const totalFrames = Math.ceil(DEMO_DURATION_SEC * sampleRate);
  const offline = new OfflineAudioContext(1, totalFrames, sampleRate);

  // Soft warm ambient chord pad (very low volume) to demonstrate original-track ducking clearly.
  const freqs = [196.0, 246.94, 293.66];
  const padGain = offline.createGain();
  padGain.gain.setValueAtTime(0.055, 0);
  padGain.gain.linearRampToValueAtTime(0.07, 6);
  padGain.gain.linearRampToValueAtTime(0.045, 14);
  padGain.gain.linearRampToValueAtTime(0.02, DEMO_DURATION_SEC);
  padGain.connect(offline.destination);

  for (const freq of freqs) {
    const osc = offline.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const g = offline.createGain();
    g.gain.value = 0.25;
    osc.connect(g);
    g.connect(padGain);
    osc.start(0);
    osc.stop(DEMO_DURATION_SEC);
  }

  // Gentle breeze filtered noise bed
  const noiseBuf = offline.createBuffer(1, totalFrames, sampleRate);
  const noiseData = noiseBuf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < totalFrames; i += 1) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.03 * white) / 1.03;
    noiseData[i] = last * 0.22;
  }
  const noiseSrc = offline.createBufferSource();
  noiseSrc.buffer = noiseBuf;
  const filter = offline.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 480;
  noiseSrc.connect(filter);
  filter.connect(offline.destination);
  noiseSrc.start(0);

  // Stylized two-chirp bark-like envelope at 14.5s and 15.1s
  for (const barkStart of [14.55, 15.15]) {
    const osc = offline.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(280, barkStart);
    osc.frequency.exponentialRampToValueAtTime(520, barkStart + 0.07);
    osc.frequency.exponentialRampToValueAtTime(190, barkStart + 0.22);

    const g = offline.createGain();
    g.gain.setValueAtTime(0.001, barkStart);
    g.gain.linearRampToValueAtTime(0.32, barkStart + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, barkStart + 0.24);

    osc.connect(g);
    g.connect(offline.destination);
    osc.start(barkStart);
    osc.stop(barkStart + 0.26);
  }

  const buffer = await offline.startRendering();
  const peaks = computeWaveformPeaks(buffer, 180);
  return { buffer, peaks };
}
