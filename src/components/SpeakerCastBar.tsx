import { RefreshCw, Sparkles } from 'lucide-react';
import {
  VOICE_PRESETS,
  type Speaker,
} from '../types/dubbing';

interface SpeakerCastBarProps {
  speakers: Speaker[];
  onResynthesizeSpeaker: (speakerId: string) => void;
  busySpeakerIds: Set<string>;
}

export function SpeakerCastBar({
  speakers,
  onResynthesizeSpeaker,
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
          Onshort AI automatically detects every speaker and assigns distinct Male, Female, Child, and Animal voices.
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
            AI Auto-Dub Cast
          </h2>
        </div>
        <span className="text-xs text-white/55">
          {speakers.length} {speakers.length === 1 ? 'voice' : 'voices'} auto-assigned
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
              className="flex items-center justify-between gap-3 rounded-xl border border-white/15 bg-[#0A0A0A] px-3.5 py-2.5"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: preset.color }}
                  aria-hidden="true"
                />
                <div className="min-w-0 leading-tight">
                  <div className="truncate text-xs font-semibold text-white">
                    {speaker.label}
                  </div>
                  <div className="truncate font-mono text-[11px] tabular-nums text-white/60">
                    {speaker.activeProfile} · {assignedVoice} · {Math.round(speaker.confidence * 100)}%
                  </div>
                </div>
              </div>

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
          );
        })}
      </div>
    </section>
  );
}
