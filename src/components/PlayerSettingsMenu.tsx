import { useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Gauge,
  Languages,
  Monitor,
  SlidersHorizontal,
  Volume2,
  X,
} from 'lucide-react';
import { TARGET_LANGUAGES, type AudioViewMode, type TargetLanguage } from '../types/dubbing';

export type VideoQualityId = 'auto' | '1080p' | '720p' | '480p' | '360p';

export const VIDEO_QUALITY_OPTIONS: Array<{
  id: VideoQualityId;
  label: string;
  hint: string;
  scale: number;
}> = [
  { id: 'auto', label: 'Auto', hint: 'Recommended', scale: 1 },
  { id: '1080p', label: '1080p HD', hint: 'Crispest', scale: 1 },
  { id: '720p', label: '720p HD', hint: 'Balanced', scale: 0.85 },
  { id: '480p', label: '480p', hint: 'Smooth', scale: 0.65 },
  { id: '360p', label: '360p', hint: 'Data Saver', scale: 0.48 },
];

export const PLAYBACK_SPEED_OPTIONS: number[] = [0.5, 0.75, 1, 1.25, 1.5, 2];

type SettingsPane = 'root' | 'language' | 'quality' | 'speed' | 'audio_mode';

interface PlayerSettingsMenuProps {
  open: boolean;
  onClose: () => void;
  selectedLanguage: TargetLanguage;
  onLanguageChange: (lang: TargetLanguage) => void;
  videoQuality: VideoQualityId;
  onVideoQualityChange: (q: VideoQualityId) => void;
  playbackSpeed: number;
  onPlaybackSpeedChange: (speed: number) => void;
  viewMode?: AudioViewMode;
  onViewModeChange?: (mode: AudioViewMode) => void;
  aspectMode?: '16:9' | '9:16';
  onAspectModeChange?: (aspect: '16:9' | '9:16') => void;
  /** Optional placement style */
  variant?: 'popover' | 'sheet';
}

export function PlayerSettingsMenu({
  open,
  onClose,
  selectedLanguage,
  onLanguageChange,
  videoQuality,
  onVideoQualityChange,
  playbackSpeed,
  onPlaybackSpeedChange,
  viewMode,
  onViewModeChange,
  aspectMode,
  onAspectModeChange,
  variant = 'popover',
}: PlayerSettingsMenuProps) {
  const [pane, setPane] = useState<SettingsPane>('root');

  if (!open) return null;

  const closeAndReset = () => {
    setPane('root');
    onClose();
  };

  const qualityLabel =
    VIDEO_QUALITY_OPTIONS.find((q) => q.id === videoQuality)?.label || 'Auto';
  const modeLabel =
    viewMode === 'original'
      ? 'Original'
      : viewMode === 'dub'
      ? 'AI Dub'
      : 'Side-by-Side';

  const containerClass =
    variant === 'sheet'
      ? 'w-[min(17.5rem,calc(100vw-2rem))] max-h-[65dvh] overflow-y-auto rounded-2xl border border-white/20 bg-[#0C0C0C]/95 text-white shadow-2xl backdrop-blur-xl'
      : 'w-[min(17.5rem,calc(100vw-2rem))] max-h-[min(360px,62dvh)] overflow-y-auto rounded-2xl border border-white/20 bg-[#0C0C0C]/95 text-white shadow-2xl backdrop-blur-xl';

  return (
    <div
      role="dialog"
      aria-label="Player settings"
      onClick={(e) => e.stopPropagation()}
      className={containerClass}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/12 px-3 py-2.5">
        {pane === 'root' ? (
          <span className="text-xs font-bold tracking-tight text-white">Settings</span>
        ) : (
          <button
            type="button"
            onClick={() => setPane('root')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-white hover:text-white/80"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            {pane === 'language'
              ? 'Dub Language'
              : pane === 'quality'
              ? 'Video Quality'
              : pane === 'speed'
              ? 'Playback Speed'
              : 'Audio Mode'}
          </button>
        )}
        <button
          type="button"
          onClick={closeAndReset}
          aria-label="Close settings"
          className="flex h-6 w-6 items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Root Menu */}
      {pane === 'root' && (
        <div className="p-1.5">
          <button
            type="button"
            onClick={() => setPane('language')}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs hover:bg-white/10"
          >
            <span className="flex items-center gap-2.5 font-medium text-white">
              <Languages className="h-4 w-4 text-white/70" aria-hidden="true" />
              Dub language
            </span>
            <span className="flex items-center gap-1 text-white/65">
              {selectedLanguage.name}
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setPane('quality')}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs hover:bg-white/10"
          >
            <span className="flex items-center gap-2.5 font-medium text-white">
              <SlidersHorizontal className="h-4 w-4 text-white/70" aria-hidden="true" />
              Quality
            </span>
            <span className="flex items-center gap-1 text-white/65">
              {qualityLabel}
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setPane('speed')}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs hover:bg-white/10"
          >
            <span className="flex items-center gap-2.5 font-medium text-white">
              <Gauge className="h-4 w-4 text-white/70" aria-hidden="true" />
              Playback speed
            </span>
            <span className="flex items-center gap-1 font-mono text-white/65">
              {playbackSpeed === 1 ? 'Normal' : `${playbackSpeed}×`}
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>

          {viewMode && onViewModeChange && (
            <button
              type="button"
              onClick={() => setPane('audio_mode')}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs hover:bg-white/10"
            >
              <span className="flex items-center gap-2.5 font-medium text-white">
                <Volume2 className="h-4 w-4 text-white/70" aria-hidden="true" />
                Audio track
              </span>
              <span className="flex items-center gap-1 text-white/65">
                {modeLabel}
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </button>
          )}

          {aspectMode && onAspectModeChange && (
            <div className="mt-1 border-t border-white/10 px-3 pb-1.5 pt-2.5">
              <div className="mb-2 flex items-center gap-2 text-[11px] font-medium text-white/65">
                <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
                Screen view
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {(['9:16', '16:9'] as const).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => onAspectModeChange(ratio)}
                    className={`h-8 rounded-lg text-xs font-semibold transition-colors ${
                      aspectMode === ratio
                        ? 'bg-white text-black'
                        : 'bg-white/10 text-white/80 hover:bg-white/15'
                    }`}
                  >
                    {ratio === '9:16' ? '9:16 Shorts' : '16:9 Wide'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Language List */}
      {pane === 'language' && (
        <div className="p-1.5">
          {TARGET_LANGUAGES.map((lang) => {
            const active = lang.code === selectedLanguage.code;
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => {
                  onLanguageChange(lang);
                  closeAndReset();
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs ${
                  active ? 'bg-white text-black font-semibold' : 'text-white/85 hover:bg-white/10'
                }`}
              >
                <span>
                  {lang.name}{' '}
                  <span className={active ? 'text-black/60' : 'text-white/50'}>
                    ({lang.nativeName})
                  </span>
                </span>
                {active && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}

      {/* Video Quality List */}
      {pane === 'quality' && (
        <div className="p-1.5">
          {VIDEO_QUALITY_OPTIONS.map((q) => {
            const active = q.id === videoQuality;
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => {
                  onVideoQualityChange(q.id);
                  closeAndReset();
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs ${
                  active ? 'bg-white text-black font-semibold' : 'text-white/85 hover:bg-white/10'
                }`}
              >
                <span>
                  {q.label}{' '}
                  <span className={active ? 'text-black/60' : 'text-white/50'}>
                    · {q.hint}
                  </span>
                </span>
                {active && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}

      {/* Playback Speed List */}
      {pane === 'speed' && (
        <div className="p-1.5">
          {PLAYBACK_SPEED_OPTIONS.map((speed) => {
            const active = speed === playbackSpeed;
            return (
              <button
                key={speed}
                type="button"
                onClick={() => {
                  onPlaybackSpeedChange(speed);
                  closeAndReset();
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 font-mono text-xs ${
                  active ? 'bg-white text-black font-semibold' : 'text-white/85 hover:bg-white/10'
                }`}
              >
                <span>{speed === 1 ? '1× (Normal)' : `${speed}×`}</span>
                {active && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}

      {/* Audio Mode List */}
      {pane === 'audio_mode' && viewMode && onViewModeChange && (
        <div className="p-1.5">
          {(
            [
              { id: 'dub', label: 'AI Dub', hint: 'Translated voices' },
              { id: 'side_by_side', label: 'Side-by-Side', hint: 'Dual subtitles + dub' },
              { id: 'original', label: 'Original Audio', hint: 'Source voice track' },
            ] as const
          ).map((opt) => {
            const active = viewMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onViewModeChange(opt.id);
                  closeAndReset();
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs ${
                  active ? 'bg-white text-black font-semibold' : 'text-white/85 hover:bg-white/10'
                }`}
              >
                <span>
                  {opt.label}{' '}
                  <span className={active ? 'text-black/60' : 'text-white/50'}>
                    · {opt.hint}
                  </span>
                </span>
                {active && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
