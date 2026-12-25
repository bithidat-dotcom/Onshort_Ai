import { Play, RefreshCw, AlertCircle, Volume2 } from 'lucide-react';
import {
  VOICE_PRESETS,
  type AnimalDubMode,
  type AudioViewMode,
  type DubSegment,
  type Speaker,
  type VoiceProfile,
} from '../types/dubbing';
import { formatTimecode } from '../utils/dubbingLogic';

interface ScriptInspectorProps {
  segments: DubSegment[];
  speakersById: Map<string, Speaker>;
  viewMode: AudioViewMode;
  animalDubMode: AnimalDubMode;
  activeSegmentIds: Set<string>;
  selectedSegmentId: string | null;
  onSelectSegment: (seg: DubSegment) => void;
  onSeek: (timeSec: number) => void;
  onUpdateTranslatedText: (segmentId: string, text: string) => void;
  onResynthesizeSegment: (segmentId: string) => void;
  onPreviewSegment: (segmentId: string) => void;
}

export function ScriptInspector({
  segments,
  speakersById,
  viewMode,
  animalDubMode,
  activeSegmentIds,
  selectedSegmentId,
  onSelectSegment,
  onSeek,
  onUpdateTranslatedText,
  onResynthesizeSegment,
  onPreviewSegment,
}: ScriptInspectorProps) {
  const ordered = [...segments].sort((a, b) => a.startSec - b.startSec);

  return (
    <aside
      aria-label="Timestamped script and subtitles"
      className="flex h-full min-h-[320px] flex-col bg-black"
    >
      <div className="flex items-center justify-between border-b border-white/15 px-4 py-3">
        <div>
          <h2 className="text-xs font-semibold text-white">
            {viewMode === 'side_by_side'
              ? 'Side-by-Side Subtitles'
              : viewMode === 'original'
              ? 'Original Transcript'
              : 'Translated AI Dub Script'}
          </h2>
          <p className="mt-0.5 text-[11px] text-white/55">
            Click any line to seek · Edit translated lines to adjust timing
          </p>
        </div>
        <span className="font-mono text-[11px] tabular-nums text-white/55">
          {ordered.length} cues
        </span>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {ordered.length === 0 ? (
          <div className="flex h-44 flex-col items-center justify-center rounded-xl border border-dashed border-white/20 px-4 text-center">
            <p className="text-xs font-medium text-white/80">
              No transcript cues yet
            </p>
            <p className="mt-1 text-[11px] text-white/50">
              Upload a video or tap Play on a Movie / K-Drama to generate live AI subtitles and voices.
            </p>
          </div>
        ) : (
          ordered.map((seg) => {
            const speaker = speakersById.get(seg.speakerId);
            const activeProfile: VoiceProfile = speaker?.activeProfile ?? 'Male';
            const preset = VOICE_PRESETS[activeProfile];
            const isActive = activeSegmentIds.has(seg.id);
            const isSelected = seg.id === selectedSegmentId;
            const isAnimalPreserved =
              seg.kind === 'animal_sound' && animalDubMode === 'preserve_sounds';
            const isAmbience = seg.kind === 'sfx_ambience';

            return (
              <div
                key={seg.id}
                onClick={() => onSelectSegment(seg)}
                className={`rounded-xl border p-3 transition-colors ${
                  isActive
                    ? 'border-white bg-[#121212]'
                    : isSelected
                    ? 'border-white/40 bg-[#0B0B0B]'
                    : 'border-white/15 bg-[#070707] hover:border-white/30'
                }`}
              >
                {/* Cue Meta Header */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: isAmbience ? '#647084' : preset.color }}
                      aria-hidden="true"
                    />
                    <span className="truncate text-xs font-semibold text-white">
                      {isAmbience
                        ? seg.soundLabel || 'Ambience / Foley'
                        : speaker?.label || 'Speaker'}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSeek(seg.startSec);
                      }}
                      className="whitespace-nowrap font-mono text-[11px] tabular-nums text-white/55 hover:text-white"
                      title={`Jump to ${formatTimecode(seg.startSec)}`}
                    >
                      {formatTimecode(seg.startSec)}–{formatTimecode(seg.endSec)}
                    </button>
                  </div>

                  {!isAmbience && speaker && (
                    <span className="shrink-0 rounded-md border border-white/15 bg-black px-2 py-0.5 font-mono text-[10px] font-medium text-white/75">
                      {speaker.activeProfile} · {speaker.customVoice || preset.geminiVoice}
                    </span>
                  )}
                </div>

                {/* Cue Text Content */}
                <div className="mt-2 space-y-1.5">
                  {viewMode === 'side_by_side' ? (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <span className="mb-0.5 block text-[10px] font-medium text-white/45">
                          Original
                        </span>
                        <p className="text-xs leading-relaxed text-white/75">
                          {seg.originalText}
                        </p>
                      </div>
                      {!isAmbience && (
                        <div>
                          <label
                            htmlFor={`trans-${seg.id}`}
                            className="mb-0.5 block text-[10px] font-medium text-white/85"
                          >
                            Translated
                          </label>
                          <textarea
                            id={`trans-${seg.id}`}
                            value={seg.translatedText}
                            rows={2}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => onUpdateTranslatedText(seg.id, e.target.value)}
                            placeholder={
                              isAnimalPreserved
                                ? 'Original animal audio preserved'
                                : 'Translation appears here…'
                            }
                            className="w-full resize-none rounded border border-white/20 bg-black px-2 py-1 text-xs leading-relaxed text-white placeholder-white/35 focus:border-white focus:outline-none"
                          />
                        </div>
                      )}
                    </div>
                  ) : viewMode === 'original' ? (
                    <p className="text-xs leading-relaxed text-white/85">
                      {seg.originalText}
                    </p>
                  ) : isAmbience ? (
                    <p className="text-xs text-white/60">
                      {seg.originalText}
                    </p>
                  ) : (
                    <textarea
                      aria-label={`Translated dialogue at ${formatTimecode(seg.startSec)}`}
                      value={seg.translatedText}
                      rows={2}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => onUpdateTranslatedText(seg.id, e.target.value)}
                      placeholder={
                        isAnimalPreserved
                          ? 'Original animal vocalization preserved (enable Stylized Animal Dub to voice-act)'
                          : 'Translation will appear after processing…'
                      }
                      className="w-full resize-none rounded border border-white/20 bg-black px-2 py-1.5 text-xs leading-relaxed text-white placeholder-white/35 focus:border-white focus:outline-none"
                    />
                  )}
                </div>

                {/* Cue Footer: Emotion · Status · Actions */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 text-white/55">
                    <span>{seg.emotion}</span>
                    {!isAmbience && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{seg.energy}</span>
                      </>
                    )}
                    {seg.playbackRate && Math.abs(seg.playbackRate - 1) >= 0.04 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-white/75">
                          {seg.playbackRate.toFixed(2)}× sync
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        seg.status === 'ready'
                          ? 'text-white'
                          : seg.status === 'error'
                          ? 'text-red-400'
                          : seg.status === 'synthesizing'
                          ? 'text-white/80'
                          : 'text-white/55'
                      }
                    >
                      {seg.status === 'ready'
                        ? 'Synced'
                        : seg.status === 'synthesizing'
                        ? 'Synthesizing…'
                        : seg.status === 'preserved'
                        ? isAnimalPreserved
                          ? 'Preserved audio'
                          : 'Ambience kept'
                        : seg.status === 'error'
                        ? 'Error'
                        : 'Pending'}
                    </span>
                  </div>

                  {!isAmbience && (
                    <div className="flex items-center gap-1.5">
                      {seg.audioBase64 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPreviewSegment(seg.id);
                          }}
                          className="inline-flex h-6 items-center gap-1 rounded border border-white/25 bg-black px-2 text-[11px] font-medium text-white hover:bg-white hover:text-black"
                          aria-label={`Play dubbed audio for cue at ${formatTimecode(seg.startSec)}`}
                        >
                          {isActive ? (
                            <Volume2 className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <Play className="h-3 w-3" aria-hidden="true" />
                          )}
                          Play
                        </button>
                      )}
                      {(!isAnimalPreserved || seg.kind === 'speech') && (
                        <button
                          type="button"
                          disabled={seg.status === 'synthesizing' || !seg.translatedText.trim()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onResynthesizeSegment(seg.id);
                          }}
                          className="inline-flex h-6 items-center gap-1 rounded bg-white px-2 text-[11px] font-semibold text-black hover:bg-white/85 disabled:opacity-40"
                          aria-label={`Re-synthesize cue at ${formatTimecode(seg.startSec)}`}
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${seg.status === 'synthesizing' ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          Re-dub
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {seg.errorMessage && (
                  <div className="mt-2 flex items-start gap-1.5 rounded border border-red-500/40 bg-red-950/40 px-2 py-1.5 text-[11px] text-red-200">
                    <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{seg.errorMessage}</span>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
