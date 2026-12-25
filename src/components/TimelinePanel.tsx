import { useMemo } from 'react';
import {
  VOICE_PRESETS,
  type ChunkProgress,
  type DubSegment,
  type MixSettings,
  type Speaker,
} from '../types/dubbing';
import { computeDuckingGain, formatTimecode } from '../utils/dubbingLogic';

interface TimelinePanelProps {
  durationSec: number;
  currentTimeSec: number;
  waveformPeaks: number[];
  speakers: Speaker[];
  segments: DubSegment[];
  chunks: ChunkProgress[];
  mix: MixSettings;
  selectedSegmentId: string | null;
  onSeek: (timeSec: number) => void;
  onSelectSegment: (seg: DubSegment) => void;
}

export function TimelinePanel({
  durationSec,
  currentTimeSec,
  waveformPeaks,
  speakers,
  segments,
  chunks,
  mix,
  selectedSegmentId,
  onSeek,
  onSelectSegment,
}: TimelinePanelProps) {
  const safeDuration = Math.max(1, durationSec);
  const playheadPct = Math.max(0, Math.min(100, (currentTimeSec / safeDuration) * 100));

  const ticks = useMemo(() => {
    const count = safeDuration <= 25 ? 6 : safeDuration <= 90 ? 8 : 10;
    const step = safeDuration / count;
    return Array.from({ length: count + 1 }, (_, i) => Number((i * step).toFixed(1)));
  }, [safeDuration]);

  // Precompute ducking envelope SVG points so user can visually verify original audio ducking.
  const duckEnvelopePath = useMemo(() => {
    const samples = 120;
    const points: string[] = [];
    for (let i = 0; i <= samples; i += 1) {
      const t = (i / samples) * safeDuration;
      const g = computeDuckingGain(t, segments, { ...mix, originalVolume: 1 }, 0.22);
      const x = (i / samples) * 100;
      const y = (1 - g) * 90 + 5; // 5% top = full vol, 95% bottom = ducked
      points.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`);
    }
    return points.join(' ');
  }, [safeDuration, segments, mix]);

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * safeDuration);
  };

  const trackSpeakers = speakers.slice(0, 5);
  const sfxSegments = segments.filter((s) => s.kind === 'sfx_ambience');

  return (
    <section
      aria-label="Synchronized audio timeline"
      className="flex flex-col border-t border-white/15 bg-black"
    >
      {/* Header Row with Chunk Progress */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-2 text-xs">
        <div className="flex items-center gap-3 text-white/65">
          <span className="font-semibold text-white">Timeline</span>
          <span aria-hidden="true" className="text-white/30">·</span>
          <span className="font-mono tabular-nums text-white/85">
            {formatTimecode(currentTimeSec)} / {formatTimecode(safeDuration)}
          </span>
        </div>

        {chunks.length > 0 && (
          <div className="flex items-center gap-2 text-[11px] text-white/60">
            <span>
              Chunks ready:{' '}
              <span className="font-mono tabular-nums text-white">
                {chunks.filter((c) => c.status === 'ready').length}/{chunks.length}
              </span>
            </span>
            <div className="flex items-center gap-1" aria-hidden="true">
              {chunks.map((c) => (
                <span
                  key={c.index}
                  className="h-1.5 w-6 rounded-full"
                  style={{
                    backgroundColor:
                      c.status === 'ready'
                        ? '#FFFFFF'
                        : c.status === 'error'
                        ? '#DC4A4A'
                        : c.status === 'analyzing' || c.status === 'synthesizing'
                        ? '#9CA3AF'
                        : '#27272A',
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Scrollable Multi-Track Canvas */}
      <div className="overflow-x-auto px-5 py-3">
        <div className="min-w-[680px]">
          {/* Ruler */}
          <div className="grid grid-cols-[130px_1fr] items-end gap-3 pb-1.5">
            <span className="text-[11px] text-white/50">Track</span>
            <div
              role="slider"
              tabIndex={0}
              aria-label="Timeline playhead position"
              aria-valuemin={0}
              aria-valuemax={Number(safeDuration.toFixed(1))}
              aria-valuenow={Number(currentTimeSec.toFixed(1))}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') onSeek(Math.min(safeDuration, currentTimeSec + 1));
                if (e.key === 'ArrowLeft') onSeek(Math.max(0, currentTimeSec - 1));
              }}
              onClick={handleTrackClick}
              className="relative h-5 cursor-pointer select-none border-b border-white/15"
            >
              {ticks.map((t, idx) => {
                const pct = (t / safeDuration) * 100;
                return (
                  <div
                    key={idx}
                    style={{ left: `${pct}%` }}
                    className={`absolute bottom-0 flex flex-col items-center ${
                      idx === 0 ? 'translate-x-0' : idx === ticks.length - 1 ? '-translate-x-full' : '-translate-x-1/2'
                    }`}
                  >
                    <span className="mb-0.5 font-mono text-[10px] tabular-nums text-white/55">
                      {formatTimecode(t).replace(/\.0$/, '')}
                    </span>
                    <span className="h-1.5 w-px bg-white/25" />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tracks Stack with Shared Playhead */}
          <div className="relative space-y-1.5 pt-1">
            {/* Shared playhead indicator positioned over right track column */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-[142px] right-0 z-20"
            >
              <div
                style={{ left: `${playheadPct}%` }}
                className="absolute inset-y-0 w-[1.5px] -translate-x-1/2 bg-white"
              >
                <div className="absolute -top-1.5 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rotate-45 rounded-[1px] bg-white" />
              </div>
            </div>

            {/* Original Audio Waveform + Ducking Envelope */}
            <div className="grid grid-cols-[130px_1fr] items-center gap-3">
              <div className="truncate text-xs text-white/70">
                Original + Duck
              </div>
              <div
                onClick={handleTrackClick}
                className="relative h-12 cursor-pointer overflow-hidden rounded-md border border-white/15 bg-[#090909]"
              >
                {/* Waveform Bars */}
                <div className="flex h-full items-center justify-between gap-px px-0.5">
                  {waveformPeaks.map((peak, idx) => {
                    const barRatio = idx / Math.max(1, waveformPeaks.length - 1);
                    const played = barRatio * 100 <= playheadPct;
                    return (
                      <span
                        key={idx}
                        style={{ height: `${Math.max(12, Math.round(peak * 88))}%` }}
                        className={`w-full max-w-[3px] rounded-full ${
                          played ? 'bg-white/60' : 'bg-white/20'
                        }`}
                      />
                    );
                  })}
                </div>
                {/* Ducking gain curve */}
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  aria-hidden="true"
                >
                  <path
                    d={duckEnvelopePath}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeOpacity="0.72"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              </div>
            </div>

            {/* Speaker Tracks */}
            {trackSpeakers.map((speaker) => {
              const preset = VOICE_PRESETS[speaker.activeProfile];
              const speakerSegs = segments.filter(
                (s) => s.speakerId === speaker.id && s.kind !== 'sfx_ambience'
              );
              return (
                <div
                  key={speaker.id}
                  className="grid grid-cols-[130px_1fr] items-center gap-3"
                >
                  <div className="flex items-center gap-2 truncate text-xs text-white/85">
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: preset.color }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{speaker.label}</span>
                  </div>
                  <div
                    onClick={handleTrackClick}
                    className="relative h-9 cursor-pointer rounded-md border border-white/15 bg-[#090909]"
                  >
                    {speakerSegs.map((seg) => {
                      const leftPct = (seg.startSec / safeDuration) * 100;
                      const widthPct = Math.max(
                        1.5,
                        ((seg.endSec - seg.startSec) / safeDuration) * 100
                      );
                      const isSelected = seg.id === selectedSegmentId;
                      const labelText = seg.translatedText || seg.originalText;
                      return (
                        <button
                          key={seg.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSegment(seg);
                            onSeek(seg.startSec);
                          }}
                          title={`${speaker.label} (${formatTimecode(seg.startSec)}): ${labelText}`}
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            backgroundColor: preset.trackBg,
                            borderColor: isSelected ? '#F8FAFC' : preset.color,
                          }}
                          className="absolute top-1 bottom-1 flex items-center overflow-hidden rounded border px-1.5 text-left text-[11px] font-medium text-[#F1F5F9] transition-opacity hover:opacity-100"
                        >
                          <span className="truncate">
                            {seg.kind === 'animal_sound' && mix.animalDubMode === 'preserve_sounds'
                              ? `Preserved · ${seg.soundLabel || 'Animal sound'}`
                              : labelText}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {/* Ambience & Foley Strip (if detected) */}
            {sfxSegments.length > 0 && (
              <div className="grid grid-cols-[130px_1fr] items-center gap-3">
                <div className="truncate text-xs text-white/55">
                  Ambience / Foley
                </div>
                <div
                  onClick={handleTrackClick}
                  className="relative h-6 cursor-pointer rounded-md border border-white/10 bg-[#080808]"
                >
                  {sfxSegments.map((seg) => {
                    const leftPct = (seg.startSec / safeDuration) * 100;
                    const widthPct = Math.max(
                      2,
                      ((seg.endSec - seg.startSec) / safeDuration) * 100
                    );
                    return (
                      <div
                        key={seg.id}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        className="absolute top-0.5 bottom-0.5 flex items-center overflow-hidden rounded border border-white/20 bg-white/10 px-2 text-[10px] text-white/75"
                      >
                        <span className="truncate">
                          {seg.soundLabel || seg.originalText}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
