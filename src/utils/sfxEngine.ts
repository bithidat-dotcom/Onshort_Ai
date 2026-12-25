export type SfxPresetId =
  | 'none'
  | 'rain_city'
  | 'night_breeze'
  | 'palace_drone'
  | 'suspense_pulse'
  | 'ocean_waves'
  | 'kitchen_steam'
  | 'space_hum'
  | 'park_birds';

export interface SfxPresetMeta {
  id: SfxPresetId;
  label: string;
  description: string;
  oneShotLabel?: string;
}

export const SFX_PRESETS: SfxPresetMeta[] = [
  { id: 'none', label: 'Off', description: 'No generated background SFX bed' },
  { id: 'rain_city', label: 'Seoul Rain', description: 'Filtered night rainfall & distant city hum' },
  { id: 'night_breeze', label: 'Night Breeze', description: 'Soft swirling wind for outdoor drama scenes' },
  { id: 'palace_drone', label: 'Royal Drone', description: 'Warm historical low strings & wind chime tone' },
  { id: 'suspense_pulse', label: 'Noir Tension', description: 'Low thriller sub-drone with subtle heartbeat pulse' },
  { id: 'ocean_waves', label: 'Ocean Waves', description: 'Slow rolling surf swell and coastal air' },
  { id: 'kitchen_steam', label: 'Alley Steam', description: 'Warm hiss of midnight street food steam & rain' },
  { id: 'space_hum', label: 'Cabin Hum', description: 'Deep orbital spacecraft ambient resonance' },
  { id: 'park_birds', label: 'Park Birds', description: 'Gentle afternoon breeze & soft distant chirps' },
];

export type OneShotSfxId = 'thunder' | 'heartbeat' | 'footsteps' | 'chime' | 'door_slam' | 'whoosh';

export const ONE_SHOT_SFX: Array<{ id: OneShotSfxId; label: string }> = [
  { id: 'thunder', label: 'Thunder' },
  { id: 'heartbeat', label: 'Heartbeat' },
  { id: 'footsteps', label: 'Footsteps' },
  { id: 'chime', label: 'Chime' },
  { id: 'door_slam', label: 'Door' },
  { id: 'whoosh', label: 'Whoosh' },
];

function createNoiseBuffer(ctx: AudioContext, seconds = 4): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const len = Math.floor(seconds * sampleRate);
  const buffer = ctx.createBuffer(1, len, sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i += 1) {
    const white = Math.random() * 2 - 1;
    // Pink-ish smoothing
    last = (last + 0.04 * white) / 1.04;
    data[i] = last * 2.2;
  }
  return buffer;
}

/**
 * Real-time procedural Web Audio sound effect & ambience synthesizer.
 * Runs instantaneously alongside dubbed dialogue with zero latency or paid API gating.
 */
export class RealtimeSfxEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeNodes: AudioNode[] = [];
  private activeTimers: number[] = [];
  private activePreset: SfxPresetId = 'none';
  private volume = 0.35;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.06);
    }
  }

  public stopBed(): void {
    for (const id of this.activeTimers) {
      window.clearInterval(id);
    }
    this.activeTimers = [];

    for (const node of this.activeNodes) {
      try {
        if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
          (node as AudioScheduledSourceNode).stop();
        }
      } catch {
        // node may already be stopped
      }
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeNodes = [];
    this.activePreset = 'none';
  }

  public startBed(preset: SfxPresetId): void {
    if (preset === this.activePreset && preset !== 'none') return;
    this.stopBed();
    if (preset === 'none') return;

    const ctx = this.ensureContext();
    const out = this.masterGain!;
    this.activePreset = preset;

    const noiseSrc = (loop = true) => {
      const src = ctx.createBufferSource();
      src.buffer = createNoiseBuffer(ctx, 4);
      src.loop = loop;
      return src;
    };

    if (preset === 'rain_city') {
      // High gentle rain hiss
      const rain = noiseSrc(true);
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = 1800;
      hp.Q.value = 0.6;
      const rg = ctx.createGain();
      rg.gain.value = 0.55;
      rain.connect(hp);
      hp.connect(rg);
      rg.connect(out);
      rain.start();

      // Low city traffic rumble
      const city = noiseSrc(true);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 190;
      const cg = ctx.createGain();
      cg.gain.value = 0.6;
      city.connect(lp);
      lp.connect(cg);
      cg.connect(out);
      city.start();

      this.activeNodes.push(rain, hp, rg, city, lp, cg);
    } else if (preset === 'night_breeze' || preset === 'ocean_waves') {
      const src = noiseSrc(true);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = preset === 'ocean_waves' ? 420 : 620;

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = preset === 'ocean_waves' ? 0.14 : 0.18;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = preset === 'ocean_waves' ? 280 : 340;
      lfo.connect(lfoGain);
      lfoGain.connect(lp.frequency);

      const g = ctx.createGain();
      g.gain.value = 0.65;
      src.connect(lp);
      lp.connect(g);
      g.connect(out);
      src.start();
      lfo.start();
      this.activeNodes.push(src, lp, lfo, lfoGain, g);
    } else if (preset === 'palace_drone') {
      const freqs = [110, 164.81, 220];
      const bus = ctx.createGain();
      bus.gain.value = 0.18;
      bus.connect(out);
      this.activeNodes.push(bus);

      for (const f of freqs) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = 0.35;
        osc.connect(g);
        g.connect(bus);
        osc.start();
        this.activeNodes.push(osc, g);
      }

      const timer = window.setInterval(() => {
        if (this.activePreset === 'palace_drone') {
          this.triggerOneShot('chime', 0.25);
        }
      }, 4200);
      this.activeTimers.push(timer);
    } else if (preset === 'suspense_pulse') {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 55;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 140;
      const g = ctx.createGain();
      g.gain.value = 0.28;
      osc.connect(lp);
      lp.connect(g);
      g.connect(out);
      osc.start();
      this.activeNodes.push(osc, lp, g);

      const timer = window.setInterval(() => {
        if (this.activePreset === 'suspense_pulse') {
          this.triggerOneShot('heartbeat', 0.35);
        }
      }, 1700);
      this.activeTimers.push(timer);
    } else if (preset === 'kitchen_steam') {
      const steam = noiseSrc(true);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 3200;
      bp.Q.value = 0.5;
      const sg = ctx.createGain();
      sg.gain.value = 0.38;
      steam.connect(bp);
      bp.connect(sg);
      sg.connect(out);
      steam.start();
      this.activeNodes.push(steam, bp, sg);
    } else if (preset === 'space_hum') {
      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.value = 62;
      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 93;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 120;
      const g = ctx.createGain();
      g.gain.value = 0.24;
      osc1.connect(lp);
      osc2.connect(lp);
      lp.connect(g);
      g.connect(out);
      osc1.start();
      osc2.start();
      this.activeNodes.push(osc1, osc2, lp, g);
    } else if (preset === 'park_birds') {
      const wind = noiseSrc(true);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 380;
      const wg = ctx.createGain();
      wg.gain.value = 0.35;
      wind.connect(lp);
      lp.connect(wg);
      wg.connect(out);
      wind.start();
      this.activeNodes.push(wind, lp, wg);

      const timer = window.setInterval(() => {
        if (this.activePreset !== 'park_birds') return;
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        const base = 1700 + Math.random() * 900;
        osc.frequency.setValueAtTime(base, now);
        osc.frequency.exponentialRampToValueAtTime(base * 1.35, now + 0.08);
        osc.frequency.exponentialRampToValueAtTime(base * 0.9, now + 0.16);
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.0001, now);
        cg.gain.linearRampToValueAtTime(0.09, now + 0.02);
        cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
        osc.connect(cg);
        cg.connect(out);
        osc.start(now);
        osc.stop(now + 0.2);
      }, 2400);
      this.activeTimers.push(timer);
    }
  }

  public triggerOneShot(id: OneShotSfxId, scale = 0.7): void {
    const ctx = this.ensureContext();
    const out = this.masterGain!;
    const now = ctx.currentTime;

    if (id === 'thunder') {
      const src = ctx.createBufferSource();
      src.buffer = createNoiseBuffer(ctx, 2.5);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(420, now);
      lp.frequency.exponentialRampToValueAtTime(60, now + 2.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(1.0 * scale, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, now + 2.4);
      src.connect(lp);
      lp.connect(g);
      g.connect(out);
      src.start(now);
      src.stop(now + 2.5);
    } else if (id === 'heartbeat') {
      for (const offset of [0, 0.22]) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(offset === 0 ? 78 : 66, now + offset);
        osc.frequency.exponentialRampToValueAtTime(34, now + offset + 0.14);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now + offset);
        g.gain.linearRampToValueAtTime((offset === 0 ? 0.9 : 0.55) * scale, now + offset + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.18);
        osc.connect(g);
        g.connect(out);
        osc.start(now + offset);
        osc.stop(now + offset + 0.2);
      }
    } else if (id === 'footsteps') {
      for (let i = 0; i < 4; i += 1) {
        const t = now + i * 0.36;
        const src = ctx.createBufferSource();
        src.buffer = createNoiseBuffer(ctx, 0.12);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 320 + (i % 2) * 80;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.65 * scale, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
        src.connect(bp);
        bp.connect(g);
        g.connect(out);
        src.start(t);
        src.stop(t + 0.12);
      }
    } else if (id === 'chime') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.35 * scale, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.8);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 1.9);
    } else if (id === 'door_slam') {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(125, now);
      osc.frequency.exponentialRampToValueAtTime(38, now + 0.18);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.95 * scale, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.3);
    } else if (id === 'whoosh') {
      const src = ctx.createBufferSource();
      src.buffer = createNoiseBuffer(ctx, 0.7);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(250, now);
      bp.frequency.exponentialRampToValueAtTime(1900, now + 0.28);
      bp.frequency.exponentialRampToValueAtTime(280, now + 0.65);
      bp.Q.value = 1.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.7 * scale, now + 0.22);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
      src.connect(bp);
      bp.connect(g);
      g.connect(out);
      src.start(now);
      src.stop(now + 0.7);
    }
  }

  public dispose(): void {
    this.stopBed();
    if (this.ctx) {
      this.ctx.close().catch(() => undefined);
      this.ctx = null;
      this.masterGain = null;
    }
  }
}

export function mapSoundLabelToSfxPreset(soundLabel?: string): SfxPresetId {
  const lower = (soundLabel || '').toLowerCase();
  if (lower.includes('rain') || lower.includes('storm')) return 'rain_city';
  if (lower.includes('wind') || lower.includes('breeze')) return 'night_breeze';
  if (lower.includes('palace') || lower.includes('lantern') || lower.includes('royal')) return 'palace_drone';
  if (lower.includes('tension') || lower.includes('thriller') || lower.includes('noir')) return 'suspense_pulse';
  if (lower.includes('ocean') || lower.includes('wave') || lower.includes('sea')) return 'ocean_waves';
  if (lower.includes('steam') || lower.includes('kitchen') || lower.includes('noodle')) return 'kitchen_steam';
  if (lower.includes('space') || lower.includes('orbit') || lower.includes('ship')) return 'space_hum';
  if (lower.includes('park') || lower.includes('bird') || lower.includes('forest')) return 'park_birds';
  return 'none';
}
