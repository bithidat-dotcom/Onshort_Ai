import type { ChunkPlan, DubSegment, MixSettings } from '../types/dubbing';
import {
  computeDuckingGain,
  computePlaybackRate,
  computeRmsGain,
  planAudioChunks,
  shouldSynthesizeSegment,
} from './dubbingLogic';

export interface DecodedMediaInfo {
  audioBuffer: AudioBuffer | null;
  durationSec: number;
  waveformPeaks: number[];
  chunks: ChunkPlan[];
  usedVideoFallback: boolean;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function encodeFloat32ToWavArrayBuffer(
  samples: Float32Array,
  sampleRate: number
): ArrayBuffer {
  const numChannels = 1;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataLength = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeString(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

export function computeWaveformPeaks(buffer: AudioBuffer, bars = 180): number[] {
  const channel = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(channel.length / bars));
  const peaks: number[] = [];
  let globalMax = 0.01;

  for (let i = 0; i < bars; i += 1) {
    const start = i * step;
    const end = Math.min(channel.length, start + step);
    let maxVal = 0;
    for (let j = start; j < end; j += 1) {
      const abs = Math.abs(channel[j]);
      if (abs > maxVal) maxVal = abs;
    }
    peaks.push(maxVal);
    if (maxVal > globalMax) globalMax = maxVal;
  }

  return peaks.map((p) => Number(Math.max(0.06, p / globalMax).toFixed(3)));
}

export function computeBufferRms(buffer: AudioBuffer): number {
  const data = buffer.getChannelData(0);
  if (data.length === 0) return 0;
  let sumSq = 0;
  // Sample stride keeps long clips snappy
  const stride = Math.max(1, Math.floor(data.length / 48000));
  let count = 0;
  for (let i = 0; i < data.length; i += stride) {
    const v = data[i];
    sumSq += v * v;
    count += 1;
  }
  return Math.sqrt(sumSq / Math.max(1, count));
}

export async function sliceAudioBufferTo16kWavBase64(
  source: AudioBuffer,
  startSec: number,
  endSec: number
): Promise<string> {
  const targetRate = 16000;
  const clampedStart = Math.max(0, Math.min(source.duration, startSec));
  const clampedEnd = Math.max(clampedStart + 0.1, Math.min(source.duration, endSec));
  const dur = clampedEnd - clampedStart;
  const length = Math.max(1, Math.ceil(dur * targetRate));

  const offline = new OfflineAudioContext(1, length, targetRate);
  const srcNode = offline.createBufferSource();
  srcNode.buffer = source;
  srcNode.connect(offline.destination);
  srcNode.start(0, clampedStart, dur);

  const rendered = await offline.startRendering();
  const mono = rendered.getChannelData(0);
  const wavBuffer = encodeFloat32ToWavArrayBuffer(mono, targetRate);
  return arrayBufferToBase64(wavBuffer);
}

export async function decodeVideoAudio(
  file: File,
  fallbackDurationSec: number
): Promise<DecodedMediaInfo> {
  try {
    const arrayBuf = await file.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const audioBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));
      const durationSec = audioBuffer.duration || fallbackDurationSec;
      return {
        audioBuffer,
        durationSec,
        waveformPeaks: computeWaveformPeaks(audioBuffer, 180),
        chunks: planAudioChunks(durationSec, 18, 28),
        usedVideoFallback: false,
      };
    } finally {
      await ctx.close().catch(() => undefined);
    }
  } catch {
    // Fallback for codecs/containers the browser AudioContext cannot decode (e.g. some MKV tracks).
    const safeDuration = Math.max(1, fallbackDurationSec || 20);
    const placeholderPeaks = Array.from({ length: 180 }, (_, idx) => {
      const v = Math.abs(Math.sin(idx * 0.24) * 0.55 + Math.cos(idx * 0.09) * 0.3);
      return Number(Math.max(0.12, Math.min(0.95, v)).toFixed(3));
    });
    return {
      audioBuffer: null,
      durationSec: safeDuration,
      waveformPeaks: placeholderPeaks,
      chunks: [{ index: 0, startSec: 0, endSec: safeDuration, durationSec: safeDuration }],
      usedVideoFallback: true,
    };
  }
}

export async function decodeBase64WavBuffer(
  ctx: BaseAudioContext,
  base64: string
): Promise<AudioBuffer> {
  const buf = base64ToArrayBuffer(base64);
  return ctx.decodeAudioData(buf);
}

export async function decodeBlobToWavPayload(
  ctx: BaseAudioContext,
  blob: Blob
): Promise<{ audioBuffer: AudioBuffer; audioBase64: string; rms: number }> {
  const rawBuf = await blob.arrayBuffer();
  const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
  const targetRate = 24000;
  const frameCount = Math.max(1, Math.ceil(decoded.duration * targetRate));
  const offline = new OfflineAudioContext(1, frameCount, targetRate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start(0);
  const rendered = await offline.startRendering();
  const wavBuf = encodeFloat32ToWavArrayBuffer(rendered.getChannelData(0), targetRate);
  const rms = computeBufferRms(rendered);
  return {
    audioBuffer: rendered,
    audioBase64: arrayBufferToBase64(wavBuf),
    rms,
  };
}

export async function renderMixedDubWavBlob(
  durationSec: number,
  originalBuffer: AudioBuffer | null,
  segments: DubSegment[],
  dubBuffersById: Map<string, AudioBuffer>,
  mix: MixSettings
): Promise<Blob> {
  const sampleRate = 24000;
  const totalFrames = Math.max(sampleRate, Math.ceil(durationSec * sampleRate));
  const offline = new OfflineAudioContext(1, totalFrames, sampleRate);

  if (originalBuffer) {
    const origSource = offline.createBufferSource();
    origSource.buffer = originalBuffer;
    const origGain = offline.createGain();
    origGain.gain.setValueAtTime(mix.originalVolume, 0);

    // Sample smooth ducking gain curve every 100ms
    const stepSec = 0.1;
    for (let t = 0; t <= durationSec; t += stepSec) {
      const g = computeDuckingGain(t, segments, mix, 0.22);
      origGain.gain.linearRampToValueAtTime(g, t);
    }

    origSource.connect(origGain);
    origGain.connect(offline.destination);
    origSource.start(0);
  }

  for (const seg of segments) {
    if (!shouldSynthesizeSegment(seg, mix.animalDubMode)) continue;
    const buf = dubBuffersById.get(seg.id);
    if (!buf) continue;

    const src = offline.createBufferSource();
    src.buffer = buf;
    const targetWindow = Math.max(0.4, seg.endSec - seg.startSec);
    src.playbackRate.value = computePlaybackRate(buf.duration, targetWindow, mix.syncRateFitting);

    const segGain = offline.createGain();
    const rmsNorm = mix.normalizeLoudness ? computeRmsGain(computeBufferRms(buf)) : 1.0;
    const finalGain = Math.min(2.0, mix.dubVolume * rmsNorm);
    segGain.gain.setValueAtTime(finalGain, seg.startSec);

    src.connect(segGain);
    segGain.connect(offline.destination);
    src.start(seg.startSec);
  }

  const rendered = await offline.startRendering();
  const wavBuffer = encodeFloat32ToWavArrayBuffer(rendered.getChannelData(0), sampleRate);
  return new Blob([wavBuffer], { type: 'audio/wav' });
}

export function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
