import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronUp,
  ChevronDown,
  ThumbsUp,
  Bookmark,
  BookmarkCheck,
  Languages,
  AudioWaveform,
  Play,
  Pause,
  Sparkles,
  Volume2,
  VolumeX,
  Disc3,
  Settings,
  Share2,
  Plus,
  X,
  Loader2,
} from 'lucide-react';
import type { UnifiedVideoCard } from './CatalogHomeView';
import { ProtectedVideoCanvas } from './ProtectedVideoCanvas';
import {
  PlayerSettingsMenu,
  VIDEO_QUALITY_OPTIONS,
  type VideoQualityId,
} from './PlayerSettingsMenu';
import { SFX_PRESETS, type SfxPresetId } from '../utils/sfxEngine';
import { VOICE_PRESETS, type DubSegment, type Speaker, type TargetLanguage } from '../types/dubbing';
import {
  analyzeServerVideoChunk,
  fetchSavedDub,
  saveVideoDub,
} from '../services/libraryClient';
import { resolveApiUrl } from '../utils/apiConfig';
import { decodeBase64WavBuffer } from '../utils/audioProcessor';
import { computePlaybackRate, shouldSynthesizeSegment } from '../utils/dubbingLogic';
import {
  assignDistinctCharacterVoices,
  autoFixDubTimeline,
  normalizeRecommendedSfx,
  runWithConcurrency,
} from '../utils/autoDubEngine';

interface ReelsFeedViewProps {
  items: UnifiedVideoCard[];
  initialId?: string;
  selectedLanguage: TargetLanguage;
  onLanguageChange: (lang: TargetLanguage) => void;
  bookmarks: Set<string>;
  likedIds: Set<string>;
  sfxPreset: SfxPresetId;
  onSfxPresetChange: (preset: SfxPresetId) => void;
  onToggleLike: (item: UnifiedVideoCard) => void;
  onToggleBookmark: (item: UnifiedVideoCard) => void;
  onOpenFullDub: (item: UnifiedVideoCard) => void;
  onOpenUpload?: () => void;
  onExitReels?: () => void;
}

export function ReelsFeedView({
  items,
  initialId,
  selectedLanguage,
  onLanguageChange,
  bookmarks,
  likedIds,
  sfxPreset,
  onSfxPresetChange,
  onToggleLike,
  onToggleBookmark,
  onOpenFullDub,
  onOpenUpload,
  onExitReels,
}: ReelsFeedViewProps) {
  const startIndex = initialId
    ? Math.max(0, items.findIndex((i) => i.id === initialId))
    : 0;

  const [index, setIndex] = useState(startIndex);
  const [isPlaying, setIsPlaying] = useState(true);
  const [progress, setProgress] = useState(0); // 0..1
  const [mediaTimeSec, setMediaTimeSec] = useState(0);
  const [muted, setMuted] = useState(false);
  const [dubEnabled, setDubEnabled] = useState(true);
  const [sfxMuted, setSfxMuted] = useState(true);
  const [showAnalyze, setShowAnalyze] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [videoQuality, setVideoQuality] = useState<VideoQualityId>('auto');
  const [pulseIcon, setPulseIcon] = useState<'play' | 'pause' | null>(null);
  const [videoError, setVideoError] = useState(false);
  const [shareToast, setShareToast] = useState<string | null>(null);

  // Saved / automatic fast internal-audio AI Dub state inside Reels
  const [reelSpeakers, setReelSpeakers] = useState<Speaker[]>([]);
  const [reelSegments, setReelSegments] = useState<DubSegment[]>([]);
  const [loadingDub, setLoadingDub] = useState(false);
  const [hasDubAudio, setHasDubAudio] = useState(false);

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const dubBuffersRef = useRef<Map<string, AudioBuffer>>(new Map());
  const scheduledSegsRef = useRef<Set<string>>(new Set());
  const activeDubSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const touchStartYRef = useRef<number | null>(null);
  const wheelLockRef = useRef<number>(0);
  const pulseTimerRef = useRef<number | null>(null);
  const lastMediaSecRef = useRef<number>(0);

  useEffect(() => {
    if (!initialId) return;
    const foundIdx = items.findIndex((i) => i.id === initialId);
    if (foundIdx >= 0) setIndex(foundIdx);
  }, [initialId, items]);

  const current = items[index] || items[0];

  const getReelAudioCtx = useCallback(() => {
    if (!audioCtxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new Ctx();
    }
    return audioCtxRef.current;
  }, []);

  const stopAllReelDubSources = useCallback(() => {
    for (const src of activeDubSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    activeDubSourcesRef.current.clear();
    scheduledSegsRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      stopAllReelDubSources();
      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
    };
  }, [stopAllReelDubSources]);

  const goNext = () => setIndex((i) => Math.min(items.length - 1, i + 1));
  const goPrev = () => setIndex((i) => Math.max(0, i - 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        goPrev();
      } else if (e.key === ' ') {
        e.preventDefault();
        handleTogglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length, isPlaying]);

  // Load saved dub OR automatically run ultra-fast internal-audio Auto-Dub right inside Reels!
  useEffect(() => {
    stopAllReelDubSources();
    dubBuffersRef.current.clear();
    setHasDubAudio(false);
    setReelSpeakers([]);
    setReelSegments([]);
    setShowAnalyze(false);
    setShowSettings(false);
    setVideoError(false);
    setProgress(0);
    setMediaTimeSec(0);
    lastMediaSecRef.current = 0;
    setIsPlaying(true);

    if (!current) return;
    if (!sfxMuted) {
      const next = (current.sfxPreset as SfxPresetId) || 'none';
      onSfxPresetChange(next);
    } else {
      onSfxPresetChange('none');
    }

    let cancelled = false;
    const loadOrAutoDubReel = async () => {
      if (!current.isServer || !current.serverRef) return;
      const vid = current.serverRef;
      setLoadingDub(true);
      try {
        // 1. Instant cached dub restore if already generated
        const bundle = await fetchSavedDub(vid.id, selectedLanguage.code);
        if (cancelled) return;

        if (bundle && Array.isArray(bundle.segments) && bundle.segments.length > 0) {
          setReelSpeakers(bundle.speakers || []);
          const segs = bundle.segments as DubSegment[];
          setReelSegments(segs);

          const ctx = getReelAudioCtx();
          let readyCount = 0;
          await runWithConcurrency(segs, 6, async (seg) => {
            if (cancelled || !seg.audioBase64) return;
            try {
              const decoded = await decodeBase64WavBuffer(ctx, seg.audioBase64);
              if (!cancelled) {
                dubBuffersRef.current.set(seg.id, decoded);
                readyCount += 1;
              }
            } catch {
              // skip invalid wav
            }
          });
          if (!cancelled && readyCount > 0) {
            setHasDubAudio(true);
            return;
          }
        }

        // 2. Otherwise automatically run fast internal-audio dubbing directly (no extra button click needed!)
        if (!vid.audioSeparated) return;
        const firstWindowDur = Math.min(28, Math.max(2, vid.durationSec || 20));
        const analyzed = await analyzeServerVideoChunk({
          videoId: vid.id,
          targetLanguage: selectedLanguage.name,
          chunkIndex: 0,
          chunkStartSec: 0,
          chunkDurationSec: firstWindowDur,
          knownSpeakers: [],
        });
        if (cancelled) return;

        const lockedSpeakers = assignDistinctCharacterVoices(analyzed.speakers || [], []);
        const spkMap = new Map(lockedSpeakers.map((s) => [s.id, s]));
        setReelSpeakers(lockedSpeakers);

        const rawSegs: DubSegment[] = (analyzed.segments || []).map((s: DubSegment) => ({
          ...s,
          status: shouldSynthesizeSegment(s, 'preserve_sounds') ? 'synthesizing' : 'preserved',
        }));
        setReelSegments(rawSegs);

        const toSynth = rawSegs.filter(
          (s) => shouldSynthesizeSegment(s, 'preserve_sounds') && s.translatedText?.trim()
        );
        const ctx = getReelAudioCtx();
        const resultSegs = new Map<string, DubSegment>(rawSegs.map((s) => [s.id, s]));

        await runWithConcurrency(toSynth, 4, async (seg) => {
          if (cancelled) return;
          const spk = spkMap.get(seg.speakerId) || lockedSpeakers[0];
          if (!spk) return;
          const voice = spk.customVoice || VOICE_PRESETS[spk.activeProfile].geminiVoice;
          try {
            const resp = await fetch(resolveApiUrl('/api/dub/synthesize-segment'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                text: seg.translatedText.trim(),
                profile: spk.activeProfile,
                voice,
                bcp47: selectedLanguage.bcp47,
                emotion: seg.emotion,
                energy: seg.energy,
                kind: seg.kind,
                animalDubMode: 'preserve_sounds',
              }),
            });
            if (!resp.ok || cancelled) return;
            const payload = await resp.json();
            if (!payload?.audioBase64 || cancelled) return;
            const decoded = await decodeBase64WavBuffer(ctx, payload.audioBase64);
            if (cancelled) return;

            dubBuffersRef.current.set(seg.id, decoded);
            const win = Math.max(0.4, seg.endSec - seg.startSec);
            const voiced: DubSegment = {
              ...seg,
              audioBase64: payload.audioBase64,
              audioCacheKey: payload.audioCacheKey,
              audioMimeType: payload.mimeType || 'audio/wav',
              synthesizedDurationSec: decoded.duration,
              synthesizedProfile: spk.activeProfile,
              playbackRate: computePlaybackRate(decoded.duration, win, true),
              status: 'ready',
            };
            resultSegs.set(voiced.id, voiced);
            setReelSegments((prev) => prev.map((p) => (p.id === voiced.id ? voiced : p)));
            setHasDubAudio(true);
          } catch {
            // best effort per segment inside Reels
          }
        });

        if (cancelled) return;
        const fixed = autoFixDubTimeline(Array.from(resultSegs.values()), vid.durationSec || 20);
        setReelSegments(fixed.segments);
        if (fixed.segments.some((s) => s.status === 'ready')) {
          void saveVideoDub(vid.id, {
            targetLanguageCode: selectedLanguage.code,
            targetLanguageName: selectedLanguage.name,
            sourceLanguage: analyzed.sourceLanguage || vid.sourceLanguage || 'Auto-detected',
            recommendedSfxPreset: normalizeRecommendedSfx(analyzed.recommendedSfxPreset),
            speakers: lockedSpeakers,
            segments: fixed.segments,
          });
        }
      } catch {
        // Silent graceful fallback to original stream if Gemini rate-limited
      } finally {
        if (!cancelled) setLoadingDub(false);
      }
    };

    void loadOrAutoDubReel();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, selectedLanguage.code]);

  // Trigger synchronized AI Dub voice audio whenever mediaTimeSec advances
  useEffect(() => {
    if (!isPlaying || muted || !dubEnabled || !hasDubAudio) return;

    if (mediaTimeSec + 1.0 < lastMediaSecRef.current) {
      stopAllReelDubSources();
    }
    lastMediaSecRef.current = mediaTimeSec;

    const ctx = audioCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    if (ctx.state !== 'running') return;

    for (const seg of reelSegments) {
      if (scheduledSegsRef.current.has(seg.id)) continue;
      const buf = dubBuffersRef.current.get(seg.id);
      if (!buf) continue;
      if (mediaTimeSec >= seg.startSec - 0.12 && mediaTimeSec < seg.endSec - 0.08) {
        scheduledSegsRef.current.add(seg.id);
        const offsetSec = Math.max(0, mediaTimeSec - seg.startSec);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const win = Math.max(0.4, seg.endSec - seg.startSec);
        const rate = computePlaybackRate(buf.duration, win, true) * playbackSpeed;
        src.playbackRate.value = rate;
        src.connect(ctx.destination);
        const scaledOffset = offsetSec * rate;
        if (scaledOffset < buf.duration - 0.05) {
          activeDubSourcesRef.current.add(src);
          src.onended = () => activeDubSourcesRef.current.delete(src);
          src.start(0, scaledOffset);
        }
      }
    }
  }, [
    dubEnabled,
    hasDubAudio,
    isPlaying,
    mediaTimeSec,
    muted,
    playbackSpeed,
    reelSegments,
    stopAllReelDubSources,
  ]);

  if (!current) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center bg-black px-6 text-center">
        <p className="text-base font-semibold text-white">No Shorts uploaded yet</p>
        <p className="mt-1.5 max-w-xs text-xs text-white/60">
          Upload a video to watch full-screen with automatic multi-character AI dubbing and real likes.
        </p>
        <div className="mt-5 flex items-center gap-2.5">
          {onOpenUpload && (
            <button
              type="button"
              onClick={onOpenUpload}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-white px-4 text-xs font-semibold text-black hover:bg-white/90"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Upload Video
            </button>
          )}
          {onExitReels && (
            <button
              type="button"
              onClick={onExitReels}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/20 px-4 text-xs font-medium text-white hover:bg-white/10"
            >
              Back Home
            </button>
          )}
        </div>
      </div>
    );
  }

  const triggerPulse = (kind: 'play' | 'pause') => {
    setPulseIcon(kind);
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = window.setTimeout(() => setPulseIcon(null), 550);
  };

  const handleTogglePlay = () => {
    const ctx = getReelAudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    setIsPlaying((prev) => {
      const next = !prev;
      triggerPulse(next ? 'play' : 'pause');
      if (!next) stopAllReelDubSources();
      const v = videoElRef.current;
      if (v) {
        if (next) v.play().catch(() => undefined);
        else v.pause();
      }
      return next;
    });
  };

  const handleWheel = (e: React.WheelEvent) => {
    const now = Date.now();
    if (now - wheelLockRef.current < 480) return;
    if (Math.abs(e.deltaY) < 28) return;
    wheelLockRef.current = now;
    if (e.deltaY > 0) goNext();
    else goPrev();
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartYRef.current === null) return;
    const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
    const delta = touchStartYRef.current - endY;
    touchStartYRef.current = null;
    if (Math.abs(delta) < 55) return;
    if (delta > 0) goNext();
    else goPrev();
  };

  const handleRealShare = async () => {
    const shareUrl = `${window.location.origin}/?view=reels`;
    try {
      if (navigator.share) {
        await navigator.share({ title: current.title, url: shareUrl });
        return;
      }
      await navigator.clipboard.writeText(shareUrl);
      setShareToast('Link copied');
      window.setTimeout(() => setShareToast(null), 2000);
    } catch {
      setShareToast('Share ready');
      window.setTimeout(() => setShareToast(null), 2000);
    }
  };

  const liked = likedIds.has(current.id);
  const saved = bookmarks.has(current.id);
  const realLikeCount = current.isServer
    ? Math.max(0, Number(current.serverRef?.likesCount ?? current.likesCount) || 0)
    : liked
    ? 1
    : 0;
  const speakers = reelSpeakers;
  const activeSegments =
    reelSegments.length > 0
      ? reelSegments.filter((s) => mediaTimeSec >= s.startSec && mediaTimeSec <= s.endSec)
      : [];
  const creatorHandle = (
    current.firebaseRef?.ownerName ||
    current.serverRef?.ownerName ||
    'onshort'
  )
    .toLowerCase()
    .replace(/\s+/g, '');

  const cycleSfx = () => {
    if (sfxMuted) {
      setSfxMuted(false);
      const next = (current.sfxPreset as SfxPresetId) || 'rain_city';
      onSfxPresetChange(next === 'none' ? 'rain_city' : next);
      return;
    }
    const idx = SFX_PRESETS.findIndex((p) => p.id === sfxPreset);
    const next = SFX_PRESETS[(idx + 1) % SFX_PRESETS.length];
    onSfxPresetChange(next.id);
  };

  const shouldDuckOriginal = dubEnabled && hasDubAudio;

  return (
    <section
      aria-label="Full-screen Shorts player"
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed inset-0 z-20 flex items-center justify-center overflow-hidden bg-black pb-16 select-none"
    >
      {/* Full-bleed viewport on mobile; clean proportional full-height stage on desktop */}
      <div className="relative h-full w-full overflow-hidden bg-black sm:aspect-[9/16] sm:h-full sm:w-auto sm:max-w-full sm:rounded-2xl sm:border sm:border-white/12">
        {/* Protected Media Stage */}
        {current.isServer && current.serverRef ? (
          <ProtectedVideoCanvas
            key={current.serverRef.id}
            videoId={current.serverRef.id}
            posterUrl={current.posterUrl}
            fit="cover"
            isPlaying={isPlaying}
            muted={muted}
            volume={shouldDuckOriginal ? 0.14 : 1}
            playbackRate={playbackSpeed}
            qualityScale={
              VIDEO_QUALITY_OPTIONS.find((q) => q.id === videoQuality)?.scale ?? 1
            }
            loop
            onTogglePlay={handleTogglePlay}
            onTimeUpdate={(t, d) => {
              setMediaTimeSec(t);
              if (d > 0) setProgress(Math.max(0, Math.min(1, t / d)));
            }}
          />
        ) : current.firebaseRef?.videoUrl && !videoError ? (
          <video
            ref={videoElRef}
            key={current.firebaseRef.videoUrl}
            src={current.firebaseRef.videoUrl}
            poster={current.posterUrl}
            playsInline
            autoPlay
            loop
            muted={muted}
            disablePictureInPicture
            controlsList="nodownload noplaybackrate"
            draggable={false}
            onContextMenu={(e) => e.preventDefault()}
            onClick={handleTogglePlay}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              setMediaTimeSec(v.currentTime);
              if (v.duration > 0) setProgress(v.currentTime / v.duration);
            }}
            onError={() => setVideoError(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'Pause short' : 'Play short'}
            className="relative h-full w-full overflow-hidden bg-black"
          >
            {current.posterUrl && (
              <img
                src={current.posterUrl}
                alt={current.title}
                draggable={false}
                className="h-full w-full object-cover"
              />
            )}
          </button>
        )}

        {/* Top gradient scrim + Floating Shorts header */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/75 via-black/30 to-transparent" />
        <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between px-4 pt-4">
          <div className="flex items-center gap-2">
            {onExitReels && (
              <button
                type="button"
                onClick={onExitReels}
                aria-label="Exit Shorts"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md hover:bg-black/75 sm:hidden"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <span className="text-base font-bold tracking-tight text-white drop-shadow">
              Shorts
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const ctx = getReelAudioCtx();
                if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
                if (!hasDubAudio) {
                  onOpenFullDub(current);
                } else {
                  setDubEnabled((d) => {
                    if (d) stopAllReelDubSources();
                    return !d;
                  });
                }
              }}
              aria-label="Toggle live AI dub voice"
              className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[11px] font-bold backdrop-blur-md transition-colors ${
                hasDubAudio && dubEnabled
                  ? 'bg-white text-black'
                  : 'bg-black/50 text-white hover:bg-black/80'
              }`}
            >
              {loadingDub ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Languages className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {loadingDub
                ? 'Dubbing…'
                : hasDubAudio
                ? dubEnabled
                  ? `${selectedLanguage.name} Dub`
                  : 'Original'
                : 'Auto-Dub'}
            </button>

            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Unmute video' : 'Mute video'}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md hover:bg-black/80"
            >
              {muted ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              aria-label="Open Shorts settings"
              aria-expanded={showSettings}
              className={`flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-md transition-all ${
                showSettings ? 'rotate-45 bg-white text-black' : 'bg-black/50 text-white hover:bg-black/80'
              }`}
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {shareToast && (
          <div className="pointer-events-none absolute inset-x-0 top-16 z-30 flex justify-center">
            <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-black shadow-lg">
              {shareToast}
            </span>
          </div>
        )}

        {/* Shorts Settings Sheet */}
        {showSettings && (
          <div className="absolute right-3 top-16 z-40">
            <PlayerSettingsMenu
              open={showSettings}
              onClose={() => setShowSettings(false)}
              selectedLanguage={selectedLanguage}
              onLanguageChange={onLanguageChange}
              videoQuality={videoQuality}
              onVideoQualityChange={setVideoQuality}
              playbackSpeed={playbackSpeed}
              onPlaybackSpeedChange={(spd) => {
                setPlaybackSpeed(spd);
                if (videoElRef.current) videoElRef.current.playbackRate = spd;
              }}
              variant="sheet"
            />
          </div>
        )}

        {/* Center Play / Pause Pulse Icon */}
        {pulseIcon && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
          >
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-md">
              {pulseIcon === 'play' ? (
                <Play className="h-7 w-7 translate-x-0.5 fill-current" />
              ) : (
                <Pause className="h-7 w-7 fill-current" />
              )}
            </div>
          </div>
        )}

        {/* Live Translated Subtitle Pill above bottom scrim */}
        {activeSegments.length > 0 && (
          <div className="pointer-events-none absolute inset-x-4 bottom-40 z-20 flex flex-col items-center gap-1 text-center">
            {activeSegments.map((seg) => (
              <div
                key={seg.id}
                className="max-w-[92%] rounded-xl bg-black/75 px-3 py-1.5 backdrop-blur-md"
              >
                <p className="text-xs font-bold leading-snug text-white">
                  {dubEnabled ? seg.translatedText || seg.originalText : seg.originalText}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* Bottom gradient scrim */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-black/95 via-black/45 to-transparent" />

        {/* Right-side vertical action rail: Real Likes · AI · Save · SFX · Real Share · Dub Studio */}
        <div className="absolute bottom-20 right-3 z-20 flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={() => onToggleLike(current)}
            aria-label={liked ? 'Unlike short' : 'Like short'}
            className="flex flex-col items-center gap-1 text-white"
          >
            <span
              className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition-transform active:scale-90 ${
                liked ? 'bg-white text-black' : 'bg-black/45 text-white hover:bg-black/75'
              }`}
            >
              <ThumbsUp className={`h-5 w-5 ${liked ? 'fill-current' : ''}`} aria-hidden="true" />
            </span>
            <span className="text-[11px] font-semibold drop-shadow tabular-nums">
              {realLikeCount.toLocaleString()}
            </span>
          </button>

          {!loadingDub && (
          <button
            type="button"
            onClick={() => setShowAnalyze((v) => !v)}
            aria-label="AI voice analysis"
            className="flex flex-col items-center gap-1 text-white"
          >
            <span
              className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition-transform active:scale-90 ${
                showAnalyze ? 'bg-white text-black' : 'bg-black/45 text-white hover:bg-black/75'
              }`}
            >
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-[11px] font-semibold drop-shadow">Voices</span>
          </button>
          )}

          <button
            type="button"
            onClick={() => onToggleBookmark(current)}
            aria-label={saved ? 'Remove from saved' : 'Save short'}
            className="flex flex-col items-center gap-1 text-white"
          >
            <span
              className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition-transform active:scale-90 ${
                saved ? 'bg-white text-black' : 'bg-black/45 text-white hover:bg-black/75'
              }`}
            >
              {saved ? (
                <BookmarkCheck className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Bookmark className="h-5 w-5" aria-hidden="true" />
              )}
            </span>
            <span className="text-[11px] font-semibold drop-shadow">{saved ? 'Saved' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={cycleSfx}
            aria-label="Toggle ambient SFX"
            className="flex flex-col items-center gap-1 text-white"
          >
            <span
              className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition-transform active:scale-90 ${
                !sfxMuted && sfxPreset !== 'none'
                  ? 'bg-white text-black'
                  : 'bg-black/45 text-white hover:bg-black/75'
              }`}
            >
              <AudioWaveform className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-[11px] font-semibold drop-shadow">
              {!sfxMuted && sfxPreset !== 'none' ? 'SFX On' : 'SFX'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleRealShare()}
            aria-label="Share short"
            className="flex flex-col items-center gap-1 text-white"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-transform hover:bg-black/75 active:scale-90">
              <Share2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-[11px] font-semibold drop-shadow">Share</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenFullDub(current)}
            aria-label="Open part-by-part Dub Studio"
            className="flex flex-col items-center gap-1 text-white"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-black shadow-lg transition-transform active:scale-90">
              <Languages className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-[11px] font-semibold drop-shadow">Studio</span>
          </button>

          <div className="mt-0.5 flex h-10 w-10 items-center justify-center overflow-hidden rounded-lg border-2 border-white/75 bg-black shadow-lg">
            <Disc3
              className={`h-5 w-5 text-white ${isPlaying ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </div>
        </div>

        {/* AI Character Voice Cast Overlay */}
        {showAnalyze && !loadingDub && (
          <div className="absolute inset-x-3 bottom-40 z-30 rounded-2xl border border-white/20 bg-black/92 p-4 backdrop-blur-xl">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-white">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Locked Character Voices
              </span>
              <button
                type="button"
                onClick={() => setShowAnalyze(false)}
                className="text-xs text-white/60 hover:text-white"
              >
                Close
              </button>
            </div>
            {speakers.length > 0 ? (
              <div className="space-y-1.5">
                {speakers.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between text-xs text-white/85"
                  >
                    <span>{s.label}</span>
                    <span className="font-mono text-[11px] text-white/60">
                      {s.activeProfile} · {s.customVoice || VOICE_PRESETS[s.activeProfile].geminiVoice}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-white/70">
                Tap Studio to record or customize voices part-by-part.
              </p>
            )}
          </div>
        )}

        {/* Bottom-left Real Video Info */}
        <div className="absolute bottom-5 left-4 right-20 z-20 space-y-2 text-white">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-xs font-extrabold text-black">
              {creatorHandle.slice(0, 1).toUpperCase()}
            </div>
            <span className="truncate text-sm font-bold drop-shadow">@{creatorHandle}</span>
            <button
              type="button"
              onClick={() => onToggleBookmark(current)}
              className={`h-7 shrink-0 rounded-full px-3 text-[11px] font-bold transition-colors ${
                saved ? 'bg-white/20 text-white backdrop-blur-md' : 'bg-white text-black'
              }`}
            >
              {saved ? 'Saved' : 'Save'}
            </button>
          </div>

          <h2 className="line-clamp-2 text-[15px] font-bold leading-snug drop-shadow">
            {current.title}
          </h2>
          {current.synopsis && (
            <p className="line-clamp-1 text-xs text-white/80 drop-shadow">{current.synopsis}</p>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => onOpenFullDub(current)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-bold text-black hover:bg-white/90"
            >
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
              {hasDubAudio
                ? `Dubbing Studio · ${selectedLanguage.name}`
                : `Voice Studio · ${selectedLanguage.name}`}
            </button>
          </div>
        </div>

        {/* Bottom progress bar */}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 z-30 h-[3px] bg-white/20"
        >
          <div
            className="h-full bg-white transition-[width] duration-150"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
      </div>

      {/* Desktop Next / Previous Controls */}
      <div className="ml-5 hidden flex-col items-center gap-3 md:flex">
        <button
          type="button"
          disabled={index === 0}
          onClick={goPrev}
          aria-label="Previous short"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-white/20 bg-[#121212] text-white transition-colors hover:bg-white hover:text-black disabled:opacity-30"
        >
          <ChevronUp className="h-6 w-6" aria-hidden="true" />
        </button>
        <span className="font-mono text-xs tabular-nums text-white/55">
          {index + 1}/{items.length}
        </span>
        <button
          type="button"
          disabled={index >= items.length - 1}
          onClick={goNext}
          aria-label="Next short"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-white/20 bg-[#121212] text-white transition-colors hover:bg-white hover:text-black disabled:opacity-30"
        >
          <ChevronDown className="h-6 w-6" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
