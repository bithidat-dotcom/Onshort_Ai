import type { MixSettings } from '../types/dubbing';

interface MixControlsDrawerProps {
  mix: MixSettings;
  onChange: (next: MixSettings) => void;
}

export function MixControlsDrawer({ mix, onChange }: MixControlsDrawerProps) {
  return (
    <section
      aria-label="Audio mixing settings"
      className="border-b border-white/15 bg-black px-5 py-4"
    >
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">
        {/* Mix Strategy */}
        <div>
          <span className="mb-2 block text-[11px] font-medium text-white/65">
            Dialogue mix mode
          </span>
          <div className="flex rounded-lg border border-white/20 bg-black p-0.5">
            <button
              type="button"
              onClick={() => onChange({ ...mix, mixMode: 'duck_original' })}
              className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                mix.mixMode === 'duck_original'
                  ? 'bg-white text-black'
                  : 'text-white/65 hover:text-white'
              }`}
            >
              Duck Original
            </button>
            <button
              type="button"
              onClick={() => onChange({ ...mix, mixMode: 'replace_dialogue' })}
              className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                mix.mixMode === 'replace_dialogue'
                  ? 'bg-white text-black'
                  : 'text-white/65 hover:text-white'
              }`}
            >
              Replace Dialogue
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-white/50">
            {mix.mixMode === 'duck_original'
              ? 'Smoothly lowers original speech while keeping music and foley.'
              : 'Mutes original dialogue track deeper beneath the translated voices.'}
          </p>
        </div>

        {/* Animal Audio Policy */}
        <div>
          <span className="mb-2 block text-[11px] font-medium text-white/65">
            Animal vocalizations
          </span>
          <div className="flex rounded-lg border border-white/20 bg-black p-0.5">
            <button
              type="button"
              onClick={() => onChange({ ...mix, animalDubMode: 'preserve_sounds' })}
              className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                mix.animalDubMode === 'preserve_sounds'
                  ? 'bg-white text-black'
                  : 'text-white/65 hover:text-white'
              }`}
            >
              Preserve Sounds
            </button>
            <button
              type="button"
              onClick={() => onChange({ ...mix, animalDubMode: 'stylized_dub' })}
              className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                mix.animalDubMode === 'stylized_dub'
                  ? 'bg-white text-black'
                  : 'text-white/65 hover:text-white'
              }`}
            >
              Stylized Dub
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-white/50">
            {mix.animalDubMode === 'preserve_sounds'
              ? 'Keeps natural barks, meows, and chirps untouched in the mix.'
              : 'Replaces animal cues with playful dubbed character lines.'}
          </p>
        </div>

        {/* Levels */}
        <div className="space-y-2.5">
          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <label htmlFor="mix-dub-vol" className="text-white/65">
                Translated dub level
              </label>
              <span className="font-mono tabular-nums text-white">
                {Math.round(mix.dubVolume * 100)}%
              </span>
            </div>
            <input
              id="mix-dub-vol"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={mix.dubVolume}
              onChange={(e) => onChange({ ...mix, dubVolume: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <label htmlFor="mix-orig-vol" className="text-white/65">
                Original ambience / audio
              </label>
              <span className="font-mono tabular-nums text-white">
                {Math.round(mix.originalVolume * 100)}%
              </span>
            </div>
            <input
              id="mix-orig-vol"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={mix.originalVolume}
              onChange={(e) => onChange({ ...mix, originalVolume: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <label htmlFor="mix-duck-lvl" className="text-white/65">
                Ducking floor under speech
              </label>
              <span className="font-mono tabular-nums text-white">
                {Math.round(mix.duckingLevel * 100)}%
              </span>
            </div>
            <input
              id="mix-duck-lvl"
              type="range"
              min={0}
              max={0.45}
              step={0.01}
              value={mix.duckingLevel}
              onChange={(e) => onChange({ ...mix, duckingLevel: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        </div>

        {/* Sync & Loudness Mastering */}
        <div className="space-y-3">
          <label className="flex cursor-pointer items-start gap-2.5 text-xs">
            <input
              type="checkbox"
              checked={mix.normalizeLoudness}
              onChange={(e) => onChange({ ...mix, normalizeLoudness: e.target.checked })}
              className="mt-0.5 h-3.5 w-3.5 rounded border-white/30 bg-black accent-white"
            />
            <span>
              <span className="block font-medium text-white">
                Steady speaker loudness
              </span>
              <span className="text-[11px] text-white/55">
                Levels volume evenly across Male, Female, Child, and Animal switches.
              </span>
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 text-xs">
            <input
              type="checkbox"
              checked={mix.syncRateFitting}
              onChange={(e) => onChange({ ...mix, syncRateFitting: e.target.checked })}
              className="mt-0.5 h-3.5 w-3.5 rounded border-white/30 bg-black accent-white"
            />
            <span>
              <span className="block font-medium text-white">
                Lip-sync timing fit
              </span>
              <span className="text-[11px] text-white/55">
                Gently adjusts cadence (0.85×–1.32×) to align with original scene cuts.
              </span>
            </span>
          </label>
        </div>
      </div>
    </section>
  );
}
