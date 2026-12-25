import { Lock, RefreshCw, Sparkles } from 'lucide-react';
import {
  ALTERNATE_GEMINI_VOICES,
  VOICE_PRESETS,
  type Speaker,
} from '../types/dubbing';

interface SpeakerCastBarProps {
  speakers: Speaker[];
  onResynthesizeSpeaker: (speakerId: string) => void;
  onLockSpeakerVoice: (speakerId: string, voice: string) => void;
  busySpeakerIds: Set<string>;
}

export function SpeakerCastBar({
  speakers,
  onResynthesizeSpeaker,
  onLockSpeakerVoice,
  busySpeakerIds,
}: SpeakerCastBarProps) {
  if (speakers.length === 0) {
    return (
      <section
        aria-label="AI auto-dub cast"
        className="bg-black px-5 py-10 text-center"
      >
        <p className="text-xs font-medium text-white/80">No characters mapped yet</p>
        <p className="mt-1 text-[11px] text-white/50">
          Onshort AI automatically locks one fixed voice per character (Male, Female, Child, Animal) across the entire video.
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label="AI auto-dub cast"
      className="border-t border-white/15 bg-black px-5 py-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 text-white" aria-hidden="true" />
          <h2 className="text-xs font-semibold text-white">
            Locked Character Voices
          </h2>
        </div>
        <span className="text-xs text-white/55">
          {speakers.length} {speakers.length === 1 ? 'character voice' : 'character voices'} locked
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {speakers.map((speaker) => {
          const preset = VOICE_PRESETS[speaker.activeProfile];
          const isBusy = busySpeakerIds.has(speaker.id);
          const assignedVoice = speaker.customVoice || preset.geminiVoice;

          return (
            <div
              key={speaker.id}
              className="flex flex-col gap-2.5 rounded-xl border border-white/15 bg-[#0A0A0A] p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: preset.color }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 leading-tight">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-white">
                        {speaker.label}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-white/80">
                        <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                        Locked
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-white/55">
                      {speaker.activeProfile} · {Math.round(speaker.confidence * 100)}% match
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <label className="sr-only" htmlFor={`voice-lock-${speaker.id}`}>
                  Locked voice for {speaker.label}
                </label>
                <select
                  id={`voice-lock-${speaker.id}`}
                  disabled={isBusy}
                  value={assignedVoice}
                  onChange={(e) => onLockSpeakerVoice(speaker.id, e.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-white/20 bg-black px-2 text-xs text-white focus:border-white focus:outline-none disabled:opacity-50"
                >
                  {ALTERNATE_GEMINI_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label} ({v.hint})
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onResynthesizeSpeaker(speaker.id)}
                  title={`Re-dub lines for ${speaker.label}`}
                  aria-label={`Re-dub lines for ${speaker.label}`}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-white px-3 text-xs font-semibold text-black transition-colors hover:bg-white/85 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${isBusy ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {isBusy ? 'Syncing' : 'Re-dub'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
