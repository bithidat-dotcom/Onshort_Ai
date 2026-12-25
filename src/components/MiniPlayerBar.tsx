import { Play, Pause, X } from 'lucide-react';
import { formatShortDuration } from '../utils/libraryFormat';

interface MiniPlayerBarProps {
  title: string;
  subtitle: string;
  posterUrl: string;
  videoUrl: string | null;
  currentTimeSec: number;
  durationSec: number;
  isPlaying: boolean;
  isProcessing: boolean;
  onExpand: () => void;
  onTogglePlay: () => void;
  onDismiss: () => void;
}

export function MiniPlayerBar({
  title,
  subtitle,
  posterUrl,
  videoUrl,
  currentTimeSec,
  durationSec,
  isPlaying,
  isProcessing,
  onExpand,
  onTogglePlay,
  onDismiss,
}: MiniPlayerBarProps) {
  const progressPct =
    durationSec > 0 ? Math.max(0, Math.min(100, (currentTimeSec / durationSec) * 100)) : 0;

  return (
    <div
      role="region"
      aria-label="Active video mini player"
      className="fixed inset-x-0 bottom-16 z-35 border-t border-white/15 bg-[#0A0A0A]/98 pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
    >
      {/* Thin playback progress line at top */}
      <div className="h-[2px] w-full bg-white/10">
        <div
          className="h-full bg-white transition-all duration-150"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-3 px-3 sm:px-5">
        <button
          type="button"
          onClick={onExpand}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-[#1A1A1A]">
            {videoUrl && !posterUrl ? (
              <video
                src={videoUrl}
                muted
                playsInline
                className="h-full w-full object-cover"
              />
            ) : (
              <img
                src={posterUrl}
                alt={title}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-white">{title}</p>
            <p className="truncate text-[11px] text-white/60">
              {isProcessing
                ? subtitle
                : `${formatShortDuration(currentTimeSec)} / ${formatShortDuration(durationSec)} · Tap to resume`}
            </p>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause active video' : 'Play active video'}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black transition-transform hover:bg-white/90 active:scale-95"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4 translate-x-[1px] fill-current" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close active video"
            className="flex h-9 w-9 items-center justify-center rounded-full text-white/65 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
