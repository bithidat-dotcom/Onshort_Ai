import { useState } from 'react';
import {
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AudioViewMode, TargetLanguage } from '../types/dubbing';
import { formatTimecode } from '../utils/dubbingLogic';
import { PlayerSettingsMenu, type VideoQualityId } from './PlayerSettingsMenu';

interface WatchControlsBarProps {
  visible?: boolean;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  playbackSpeed: number;
  videoQuality: VideoQualityId;
  viewMode: AudioViewMode;
  aspectMode: '16:9' | '9:16';
  selectedLanguage: TargetLanguage;
  isFullscreen: boolean;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onPlaybackSpeedChange: (speed: number) => void;
  onVideoQualityChange: (q: VideoQualityId) => void;
  onViewModeChange: (mode: AudioViewMode) => void;
  onAspectModeChange: (aspect: '16:9' | '9:16') => void;
  onLanguageChange: (lang: TargetLanguage) => void;
  onToggleFullscreen: () => void;
  onSettingsOpenChange?: (open: boolean) => void;
  onUserActivity?: () => void;
}

export function WatchControlsBar({
  visible = true,
  isPlaying,
  currentTimeSec,
  durationSec,
  volume,
  muted,
  playbackSpeed,
  videoQuality,
  viewMode,
  aspectMode,
  selectedLanguage,
  isFullscreen,
  onTogglePlay,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onPlaybackSpeedChange,
  onVideoQualityChange,
  onViewModeChange,
  onAspectModeChange,
  onLanguageChange,
  onToggleFullscreen,
  onSettingsOpenChange,
  onUserActivity,
}: WatchControlsBarProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);

  const safeDuration = Math.max(0.1, durationSec || 1);
  const progressPct = Math.max(0, Math.min(100, (currentTimeSec / safeDuration) * 100));
  const effectiveVolume = muted ? 0 : volume;

  const setMenuOpen = (next: boolean) => {
    setSettingsOpen(next);
    onSettingsOpenChange?.(next);
    if (next) onUserActivity?.();
  };

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onPointerDown={() => onUserActivity?.()}
      className={`absolute inset-x-0 bottom-0 z-30 rounded-b-2xl bg-gradient-to-t from-black/95 via-black/75 to-transparent px-3 pb-2.5 pt-10 transition-opacity duration-300 sm:px-4 ${
        visible || settingsOpen ? 'opacity-100' : 'pointer-events-none opacity-0'
      }`}
    >
      {/* Interactive Length / Timeline Scrubber */}
      <div className="group relative flex h-5 w-full items-center">
        <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/25 transition-all group-hover:h-1.5">
          <div
            className="h-full rounded-full bg-white"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <input
          type="range"
          min={0}
          max={safeDuration}
          step={0.1}
          value={Math.min(safeDuration, currentTimeSec)}
          onChange={(e) => {
            onUserActivity?.();
            onSeek(Number(e.target.value));
          }}
          aria-label="Seek video timeline"
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-md transition-transform group-hover:scale-125"
          style={{ left: `${progressPct}%` }}
        />
      </div>

      {/* Main Controls Row: Pause/Play · Length Time · Volume · Settings · Fullscreen */}
      <div className="mt-1 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1 sm:gap-1.5">
          <button
            type="button"
            onClick={() => {
              onUserActivity?.();
              onSeek(Math.max(0, currentTimeSec - 10));
            }}
            aria-label="Rewind 10 seconds"
            title="Back 10s"
            className="hidden h-8 w-8 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white sm:flex"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              onUserActivity?.();
              onTogglePlay();
            }}
            aria-label={isPlaying ? 'Pause playback' : 'Play playback'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-black shadow-md transition-transform hover:bg-white/90 active:scale-95"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4 translate-x-0.5 fill-current" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onUserActivity?.();
              onSeek(Math.min(safeDuration, currentTimeSec + 10));
            }}
            aria-label="Forward 10 seconds"
            title="Forward 10s"
            className="hidden h-8 w-8 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white sm:flex"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {/* Volume Mute + Compact Slider */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                onUserActivity?.();
                onToggleMute();
              }}
              aria-label={muted || volume === 0 ? 'Unmute volume' : 'Mute volume'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 hover:text-white"
            >
              {effectiveVolume === 0 ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : effectiveVolume < 0.5 ? (
                <Volume1 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={effectiveVolume}
              onChange={(e) => {
                onUserActivity?.();
                onVolumeChange(Number(e.target.value));
              }}
              aria-label="Volume level"
              className="hidden h-1 w-16 cursor-pointer appearance-none rounded-full bg-white/30 accent-white sm:block"
            />
          </div>

          <span className="ml-1 truncate font-mono text-[11px] tabular-nums text-white/90 sm:text-xs">
            {formatTimecode(currentTimeSec)}
            <span className="mx-1 text-white/45">/</span>
            {formatTimecode(durationSec)}
          </span>
        </div>

        {/* Right: Settings Gear · Fullscreen */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen(!settingsOpen)}
              aria-label="Open player settings"
              aria-expanded={settingsOpen}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-all ${
                settingsOpen
                  ? 'rotate-45 bg-white text-black'
                  : 'text-white/90 hover:bg-white/15 hover:text-white'
              }`}
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
            </button>

            {settingsOpen && (
              <div className="fixed inset-x-3 bottom-24 z-50 flex justify-center sm:inset-x-auto sm:right-6 md:absolute md:bottom-11 md:right-0">
                <PlayerSettingsMenu
                  open={settingsOpen}
                  onClose={() => setMenuOpen(false)}
                  selectedLanguage={selectedLanguage}
                  onLanguageChange={onLanguageChange}
                  videoQuality={videoQuality}
                  onVideoQualityChange={onVideoQualityChange}
                  playbackSpeed={playbackSpeed}
                  onPlaybackSpeedChange={onPlaybackSpeedChange}
                  viewMode={viewMode}
                  onViewModeChange={onViewModeChange}
                  aspectMode={aspectMode}
                  onAspectModeChange={onAspectModeChange}
                />
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              onUserActivity?.();
              onToggleFullscreen();
            }}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="flex h-8 w-8 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 hover:text-white"
          >
            {isFullscreen ? (
              <Minimize className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Maximize className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
