import { Volume2, Zap } from 'lucide-react';
import {
  ONE_SHOT_SFX,
  SFX_PRESETS,
  type OneShotSfxId,
  type SfxPresetId,
} from '../utils/sfxEngine';

interface SfxPanelProps {
  preset: SfxPresetId;
  volume: number;
  onPresetChange: (preset: SfxPresetId) => void;
  onVolumeChange: (vol: number) => void;
  onTriggerOneShot: (id: OneShotSfxId) => void;
}

export function SfxPanel({
  preset,
  volume,
  onPresetChange,
  onVolumeChange,
  onTriggerOneShot,
}: SfxPanelProps) {
  return (
    <section
      aria-label="Real-time background sound effect generator"
      className="space-y-4 rounded-xl border border-white/15 bg-[#090909] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Volume2 className="h-4 w-4 text-white" aria-hidden="true" />
            Real-Time Background Sound Effects
          </h3>
          <p className="mt-0.5 text-xs text-white/60">
            Generate live ambience and trigger foley cues while watching or dubbing
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <label htmlFor="sfx-vol" className="text-xs text-white/65">
            SFX Volume
          </label>
          <input
            id="sfx-vol"
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={volume}
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            className="studio-slider w-28"
          />
          <span className="w-9 text-right font-mono text-xs tabular-nums text-white">
            {Math.round(volume * 100)}%
          </span>
        </div>
      </div>

      {/* Ambience Beds */}
      <div>
        <span className="mb-2 block text-[11px] font-medium text-white/55">
          Live ambience bed
        </span>
        <div className="flex flex-wrap gap-2">
          {SFX_PRESETS.map((item) => {
            const active = preset === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onPresetChange(item.id)}
                title={item.description}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-white bg-white text-black'
                    : 'border-white/20 bg-black text-white/85 hover:border-white/55'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* One-Shot Foley Triggers */}
      <div>
        <span className="mb-2 block text-[11px] font-medium text-white/55">
          Trigger sound effect now
        </span>
        <div className="flex flex-wrap gap-2">
          {ONE_SHOT_SFX.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onTriggerOneShot(s.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-[#111111] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white hover:text-black"
            >
              <Zap className="h-3 w-3" aria-hidden="true" />
              {s.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
