import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Sun,
  Smartphone,
  Monitor,
  Upload,
  Loader2,
  AlertCircle,
  Wand2,
  Languages,
  AudioLines,
  Film,
  SlidersHorizontal,
} from 'lucide-react';
import {
  formatCodecBadge,
  shouldAutoUseUniversalEngine,
  UNIVERSAL_VIDEO_EXTENSIONS,
  type MediaStreamSummary,
  type TranscodeMode,
} from '../utils/mediaCompat';
import { formatTimecode, validateVideoFile } from '../utils/dubbingLogic';
import { resolveApiUrl } from '../utils/apiConfig';

export interface ImportedMediaResult {
  id: string;
  fileName: string;
  mode: TranscodeMode;
  streamUrl: string;
  audioUrl: string;
  info: MediaStreamSummary;
}

interface SystemVideoPlayerProps {
  onSendToAiDub: (file: File, imported?: ImportedMediaResult | null) => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function SystemVideoPlayer({ onSendToAiDub }: SystemVideoPlayerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [srcUrl, setSrcUrl] = useState<string | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [imported, setImported] = useState<ImportedMediaResult | null>(null);
  const [activeAudioTrack, setActiveAudioTrack] = useState(0);
  const [usingUniversal, setUsingUniversal] = useState(false);

  const [converting, setConverting] = useState(false);
  const [convertLabel, setConvertLabel] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [brightness, setBrightness] = useState(100);
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain');
  const [aspectMode, setAspectMode] = useState<'16:9' | '9:16'>('16:9');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [dragging, setDragging] = useState(false);

  const revokeBlob = useCallback((url: string | null) => {
    if (url && url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  }, []);

  useEffect(() => {
    return () => {
      revokeBlob(blobUrl);
    };
  }, [blobUrl, revokeBlob]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed;
  }, [speed, srcUrl]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = muted ? 0 : volume;
      videoRef.current.muted = muted;
    }
  }, [volume, muted, srcUrl]);

  const convertViaUniversalEngine = useCallback(async (file: File) => {
    setConverting(true);
    setError(null);
    setConvertLabel(`Preparing ${file.name} inside built-in system player…`);
    try {
      const resp = await fetch(resolveApiUrl('/api/media/import'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: file,
      });
      const rawData = await resp.json();
      if (!resp.ok) {
        throw new Error(rawData?.error || 'Could not convert this video inside the built-in player.');
      }
      const data: ImportedMediaResult = {
        ...rawData,
        streamUrl: resolveApiUrl(rawData.streamUrl),
        audioUrl: resolveApiUrl(rawData.audioUrl),
      };
      setImported(data);
      setActiveAudioTrack(0);
      setUsingUniversal(true);
      setSrcUrl(data.streamUrl);
      if (data.info?.durationSec) {
        setDuration(data.info.durationSec);
      }
      if (data.info?.height > data.info?.width && data.info?.height > 0) {
        setAspectMode('9:16');
      } else {
        setAspectMode('16:9');
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Built-in system player could not decode this video format.'
      );
    } finally {
      setConverting(false);
      setConvertLabel('');
    }
  }, []);

  const loadLocalFile = useCallback(
    async (file: File, forceUniversal = false) => {
      const check = validateVideoFile(file);
      if (!check.valid) {
        setError(check.error || 'Unsupported video file.');
        return;
      }
      setError(null);
      setSelectedFile(file);
      setImported(null);
      setUsingUniversal(false);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      revokeBlob(blobUrl);
      setBlobUrl(null);

      if (forceUniversal || shouldAutoUseUniversalEngine(file.name, file.type)) {
        await convertViaUniversalEngine(file);
        return;
      }

      const objectUrl = URL.createObjectURL(file);
      setBlobUrl(objectUrl);
      setSrcUrl(objectUrl);
    },
    [blobUrl, convertViaUniversalEngine, revokeBlob]
  );

  const handleVideoError = useCallback(() => {
    if (selectedFile && !usingUniversal && !converting) {
      void convertViaUniversalEngine(selectedFile);
    } else if (usingUniversal) {
      setError('Playback failed after codec conversion. Try another video file.');
    }
  }, [converting, convertViaUniversalEngine, selectedFile, usingUniversal]);

  const handleSwitchAudioTrack = useCallback(
    (trackIndex: number) => {
      if (!imported) return;
      const resumeAt = videoRef.current?.currentTime || 0;
      const wasPlaying = Boolean(videoRef.current && !videoRef.current.paused);
      setActiveAudioTrack(trackIndex);
      setSrcUrl(`/api/media/${imported.id}/stream?audio=${trackIndex}`);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.currentTime = resumeAt;
          if (wasPlaying) {
            videoRef.current.play().catch(() => undefined);
          }
        }
      }, 250);
    },
    [imported]
  );

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || !srcUrl) return;
    if (v.paused) {
      v.play().catch(() => undefined);
    } else {
      v.pause();
    }
  }, [srcUrl]);

  const seekBy = useCallback((deltaSec: number) => {
    const v = videoRef.current;
    if (!v) return;
    const maxDur = v.duration || duration || 0;
    v.currentTime = Math.max(0, Math.min(maxDur, v.currentTime + deltaSec));
  }, [duration]);

  const toggleFullscreen = useCallback(async () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // fullscreen blocked by browser frame policy
    }
  }, []);

  const togglePiP = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      // PiP not supported on current video state
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (!srcUrl) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        seekBy(10);
      } else if (e.key === 'ArrowLeft') {
        seekBy(-10);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [seekBy, srcUrl, togglePlay]);

  const acceptList = [
    'video/*',
    ...UNIVERSAL_VIDEO_EXTENSIONS,
  ].join(',');

  return (
    <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-5 bg-black px-4 py-6 sm:px-8">
      {/* Top Heading Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
            Built-In System Player
          </h1>
          <p className="mt-1 text-xs text-white/60 sm:text-sm">
            Plays MKV, MP4, MOV, AVI, WebM, FLV, WMV, TS, HEVC, and AC3 directly inside Onshort — no external player app needed.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-white px-4 text-xs font-semibold text-black hover:bg-white/85"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            {selectedFile ? 'Open Another Video' : 'Open Local Video'}
          </button>
          {selectedFile && (
            <button
              type="button"
              onClick={() => onSendToAiDub(selectedFile, imported)}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/30 bg-black px-4 text-xs font-semibold text-white hover:bg-white hover:text-black"
            >
              <Languages className="h-3.5 w-3.5" aria-hidden="true" />
              Live AI Dub This Video
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept={acceptList}
            className="sr-only"
            aria-label="Open local video in built-in system player"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              if (picked) void loadLocalFile(picked);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-xs text-red-200"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="rounded border border-red-400/40 px-2 py-0.5 text-[11px]"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Player Stage or Empty Dropzone */}
      {!selectedFile && !converting ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) void loadLocalFile(dropped);
          }}
          className={`flex min-h-[460px] flex-col items-center justify-center rounded-2xl border border-dashed px-6 text-center transition-colors ${
            dragging ? 'border-white bg-[#101010]' : 'border-white/25 bg-[#060606]'
          }`}
        >
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/20 bg-black text-white">
            <Film className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-semibold text-white">
            Drop any video that won&apos;t play in standard apps
          </h2>
          <p className="mt-2 max-w-md text-sm text-white/60">
            Supports MKV, AVI, MOV, FLV, WMV, TS, 3GP, MP4, WebM, HEVC (H.265), AC3, DTS, and multi-audio tracks — decoded right inside Onshort.
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-6 inline-flex h-11 items-center gap-2 rounded-lg bg-white px-6 text-sm font-semibold text-black hover:bg-white/85"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            Choose Video File
          </button>
          <p className="mt-4 font-mono text-[11px] text-white/45">
            MKV · AVI · MOV · MP4 · WEBM · FLV · WMV · TS · H.265 · AC3 · DTS
          </p>
        </div>
      ) : (
        <div
          ref={stageRef}
          className="flex flex-col overflow-hidden rounded-2xl border border-white/20 bg-[#050505]"
        >
          {/* Top Video Metadata Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-black px-4 py-2.5 text-xs">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="truncate font-semibold text-white">
                {selectedFile?.name || 'Playing video'}
              </span>
              {usingUniversal && (
                <span className="whitespace-nowrap font-mono text-[11px] text-white/65">
                  {formatCodecBadge(imported?.info || null)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedFile && !usingUniversal && (
                <button
                  type="button"
                  disabled={converting}
                  onClick={() => void convertViaUniversalEngine(selectedFile)}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-white/25 bg-black px-2.5 text-[11px] font-medium text-white hover:bg-white hover:text-black disabled:opacity-40"
                >
                  <Wand2 className="h-3 w-3" aria-hidden="true" />
                  Fix Video / Audio Codec
                </button>
              )}

              <div className="flex items-center rounded-md border border-white/20 bg-black p-0.5">
                <button
                  type="button"
                  onClick={() => setAspectMode('16:9')}
                  className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
                    aspectMode === '16:9' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                  }`}
                >
                  <Monitor className="h-3 w-3" aria-hidden="true" />
                  16:9
                </button>
                <button
                  type="button"
                  onClick={() => setAspectMode('9:16')}
                  className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
                    aspectMode === '9:16' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                  }`}
                >
                  <Smartphone className="h-3 w-3" aria-hidden="true" />
                  9:16
                </button>
              </div>
            </div>
          </div>

          {/* Video Viewport */}
          <div className="relative flex min-h-[220px] items-center justify-center bg-black p-2.5 sm:min-h-[360px]">
            {converting ? (
              <div className="flex flex-col items-center gap-3 text-center">
                <Loader2 className="h-8 w-8 animate-spin text-white" aria-hidden="true" />
                <p className="text-sm font-medium text-white">{convertLabel}</p>
                <p className="text-xs text-white/55">
                  Converting container &amp; audio track for smooth built-in playback…
                </p>
              </div>
            ) : srcUrl ? (
              <div
                className={`relative overflow-hidden rounded-xl bg-black ${
                  aspectMode === '9:16'
                    ? 'aspect-[9/16] max-h-[56vh] w-full max-w-[340px]'
                    : 'aspect-video max-h-[56vh] w-full max-w-[960px]'
                }`}
              >
                <video
                  ref={videoRef}
                  src={srcUrl}
                  playsInline
                  onClick={togglePlay}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => {
                    const el = e.currentTarget;
                    if (Number.isFinite(el.duration) && el.duration > 0) {
                      setDuration(el.duration);
                    }
                    el.playbackRate = speed;
                    el.volume = muted ? 0 : volume;
                    el.muted = muted;
                    if (el.videoHeight > el.videoWidth && el.videoHeight > 0 && !imported) {
                      setAspectMode('9:16');
                    }
                  }}
                  onError={handleVideoError}
                  style={{ filter: `brightness(${brightness}%)` }}
                  className={`h-full w-full cursor-pointer ${
                    fitMode === 'cover' ? 'object-cover' : 'object-contain'
                  }`}
                />
              </div>
            ) : null}
          </div>

          {/* Seek Bar + System Player Controls */}
          <div className="space-y-3 border-t border-white/15 bg-black px-4 py-3.5">
            <div className="flex items-center gap-3">
              <span className="w-14 font-mono text-[11px] tabular-nums text-white/75">
                {formatTimecode(currentTime)}
              </span>
              <input
                type="range"
                aria-label="Seek video position"
                min={0}
                max={Math.max(1, duration)}
                step={0.1}
                value={Math.min(currentTime, Math.max(1, duration))}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setCurrentTime(next);
                  if (videoRef.current) videoRef.current.currentTime = next;
                }}
                className="studio-slider flex-1"
              />
              <span className="w-14 text-right font-mono text-[11px] tabular-nums text-white/55">
                {formatTimecode(duration)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Left Playback Cluster */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => seekBy(-10)}
                  aria-label="Back 10 seconds"
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-white/20 px-2.5 text-xs font-medium text-white hover:bg-white hover:text-black"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  10s
                </button>
                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={!srcUrl || converting}
                  aria-label={isPlaying ? 'Pause video' : 'Play video'}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-white px-5 text-xs font-semibold text-black hover:bg-white/85 disabled:opacity-40"
                >
                  {isPlaying ? (
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  )}
                  {isPlaying ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  onClick={() => seekBy(10)}
                  aria-label="Forward 10 seconds"
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-white/20 px-2.5 text-xs font-medium text-white hover:bg-white hover:text-black"
                >
                  10s
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                  className="ml-1 flex h-9 w-9 items-center justify-center rounded-lg border border-white/20 text-white hover:bg-white hover:text-black"
                >
                  {muted || volume === 0 ? (
                    <VolumeX className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
                <input
                  type="range"
                  aria-label="Player volume"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setVolume(next);
                    if (next > 0 && muted) setMuted(false);
                  }}
                  className="studio-slider hidden w-20 sm:block"
                />
              </div>

              {/* Right System Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {imported && imported.info.audioTracks.length > 1 && (
                  <div className="flex items-center gap-1.5">
                    <AudioLines className="h-3.5 w-3.5 text-white/60" aria-hidden="true" />
                    <label htmlFor="sys-audio-track" className="sr-only">
                      Audio track
                    </label>
                    <select
                      id="sys-audio-track"
                      value={activeAudioTrack}
                      onChange={(e) => handleSwitchAudioTrack(Number(e.target.value))}
                      className="h-9 rounded-lg border border-white/25 bg-black px-2 text-xs text-white focus:border-white focus:outline-none"
                    >
                      {imported.info.audioTracks.map((t) => (
                        <option key={t.index} value={t.index} className="bg-black text-white">
                          {t.title || t.language} ({t.codec.toUpperCase()})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <label htmlFor="sys-speed" className="sr-only">
                  Playback speed
                </label>
                <select
                  id="sys-speed"
                  value={speed}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                  className="h-9 rounded-lg border border-white/25 bg-black px-2 font-mono text-xs text-white focus:border-white focus:outline-none"
                >
                  {SPEED_OPTIONS.map((sp) => (
                    <option key={sp} value={sp} className="bg-black text-white">
                      {sp}×
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setFitMode((m) => (m === 'contain' ? 'cover' : 'contain'))}
                  className="h-9 rounded-lg border border-white/25 px-3 text-xs font-medium text-white hover:bg-white hover:text-black"
                >
                  {fitMode === 'contain' ? 'Fit' : 'Fill'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowTools((v) => !v)}
                  aria-label="Brightness and display controls"
                  className={`inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium ${
                    showTools
                      ? 'border-white bg-white text-black'
                      : 'border-white/25 text-white hover:border-white'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => void togglePiP()}
                  aria-label="Picture in Picture"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/25 text-white hover:bg-white hover:text-black"
                >
                  <PictureInPicture2 className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => void toggleFullscreen()}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/25 text-white hover:bg-white hover:text-black"
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {showTools && (
              <div className="flex flex-wrap items-center gap-4 border-t border-white/10 pt-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <Sun className="h-4 w-4 text-white/75" aria-hidden="true" />
                  <label htmlFor="sys-brightness" className="text-white/75">
                    Brightness
                  </label>
                  <input
                    id="sys-brightness"
                    type="range"
                    min={40}
                    max={160}
                    step={5}
                    value={brightness}
                    onChange={(e) => setBrightness(Number(e.target.value))}
                    className="studio-slider w-32"
                  />
                  <span className="w-10 font-mono tabular-nums text-white">{brightness}%</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setBrightness(100);
                    setSpeed(1);
                    setFitMode('contain');
                  }}
                  className="text-white/60 underline underline-offset-4 hover:text-white"
                >
                  Reset display
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
