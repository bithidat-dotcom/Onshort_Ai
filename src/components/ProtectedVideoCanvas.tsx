import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { fetchProtectedSession } from '../services/libraryClient';
import { resolveApiUrl } from '../utils/apiConfig';
import type { ProtectedPlaybackSession } from '../utils/libraryFormat';
import { computePrefetchWindow, resolveFrameIndex } from '../utils/protectedEngine';

interface ProtectedVideoCanvasProps {
  videoId: string;
  posterUrl?: string | null;
  fit?: 'contain' | 'cover';
  isPlaying: boolean;
  muted?: boolean;
  volume?: number;
  playbackRate?: number;
  qualityScale?: number;
  loop?: boolean;
  /** Controlled playhead in seconds (used by Watch mode synced to AI dubbing). */
  currentTimeSec?: number;
  /** Called during autonomous playback (used by Reels mode). */
  onTimeUpdate?: (timeSec: number, durationSec: number) => void;
  /** Called when the user taps the player surface. */
  onTogglePlay?: () => void;
  className?: string;
}

const MAX_CACHE_FRAMES = 96;

export function ProtectedVideoCanvas({
  videoId,
  posterUrl,
  fit = 'contain',
  isPlaying,
  muted = false,
  volume = 1,
  playbackRate = 1,
  qualityScale = 1,
  loop = false,
  currentTimeSec,
  onTimeUpdate,
  onTogglePlay,
  className = '',
}: ProtectedVideoCanvasProps) {
  const mseVideoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cacheRef = useRef<Map<number, HTMLImageElement>>(new Map());
  const loadingRef = useRef<Set<number>>(new Set());
  const lastDrawnFrameRef = useRef<number>(0);
  const sessionRef = useRef<ProtectedPlaybackSession | null>(null);
  const wallStartRef = useRef<{ wallMs: number; mediaSec: number }>({ wallMs: 0, mediaSec: 0 });
  const internalTimeRef = useRef<number>(0);

  const [session, setSession] = useState<ProtectedPlaybackSession | null>(null);
  const [useMse, setUseMse] = useState(false);
  const [mseReady, setMseReady] = useState(false);
  const [firstFrameReady, setFirstFrameReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fitRef = useRef(fit);
  const isPlayingRef = useRef(isPlaying);
  const loopRef = useRef(loop);
  const playbackRateRef = useRef(playbackRate);
  const qualityScaleRef = useRef(qualityScale);
  const controlledTimeRef = useRef(currentTimeSec);
  const onTimeUpdateRef = useRef(onTimeUpdate);

  useEffect(() => {
    fitRef.current = fit;
  }, [fit]);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);
  useEffect(() => {
    loopRef.current = loop;
  }, [loop]);
  useEffect(() => {
    playbackRateRef.current = playbackRate;
    const rate = Math.max(0.5, Math.min(2, playbackRate));
    if (audioRef.current) audioRef.current.playbackRate = rate;
    if (mseVideoRef.current) mseVideoRef.current.playbackRate = rate;
  }, [playbackRate]);
  useEffect(() => {
    qualityScaleRef.current = Math.max(0.35, Math.min(1, qualityScale));
  }, [qualityScale]);
  useEffect(() => {
    controlledTimeRef.current = currentTimeSec;
  }, [currentTimeSec]);
  useEffect(() => {
    onTimeUpdateRef.current = onTimeUpdate;
  }, [onTimeUpdate]);

  // Fetch HMAC-signed playback session whenever videoId changes
  useEffect(() => {
    let cancelled = false;
    cacheRef.current.clear();
    loadingRef.current.clear();
    lastDrawnFrameRef.current = 0;
    internalTimeRef.current = 0;
    sessionRef.current = null;
    setSession(null);
    setUseMse(false);
    setMseReady(false);
    setFirstFrameReady(false);
    setError(null);

    fetchProtectedSession(videoId)
      .then((s) => {
        if (cancelled) return;
        sessionRef.current = s;
        setSession(s);
        const canMse =
          s.segmentCount > 0 &&
          Boolean(s.initUrl) &&
          Boolean(s.segUrlTemplate) &&
          typeof window !== 'undefined' &&
          'MediaSource' in window &&
          (MediaSource.isTypeSupported(s.videoCodec) ||
            MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E"'));
        setUseMse(canMse);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to start protected stream.');
      });

    return () => {
      cancelled = true;
      cacheRef.current.clear();
      loadingRef.current.clear();
    };
  }, [videoId]);

  // MSE hardware-decoded 30fps tokenized segment streamer (no downloadable MP4 URL exposed)
  useEffect(() => {
    if (!session || !useMse || !session.initUrl || !session.segUrlTemplate) return;
    const videoEl = mseVideoRef.current;
    if (!videoEl) return;

    let aborted = false;
    const ms = new MediaSource();
    const msUrl = URL.createObjectURL(ms);
    videoEl.src = msUrl;

    const codecMime = MediaSource.isTypeSupported(session.videoCodec)
      ? session.videoCodec
      : 'video/mp4; codecs="avc1.42E01E"';

    const appendBufferAsync = (sb: SourceBuffer, buf: ArrayBuffer) =>
      new Promise<void>((resolve, reject) => {
        if (aborted || ms.readyState !== 'open') {
          resolve();
          return;
        }
        const onEnd = () => {
          sb.removeEventListener('updateend', onEnd);
          sb.removeEventListener('error', onErr);
          resolve();
        };
        const onErr = () => {
          sb.removeEventListener('updateend', onEnd);
          sb.removeEventListener('error', onErr);
          reject(new Error('MSE buffer append error'));
        };
        sb.addEventListener('updateend', onEnd);
        sb.addEventListener('error', onErr);
        try {
          sb.appendBuffer(buf);
        } catch (err) {
          sb.removeEventListener('updateend', onEnd);
          sb.removeEventListener('error', onErr);
          reject(err);
        }
      });

    const onSourceOpen = async () => {
      if (aborted || ms.readyState !== 'open') return;
      try {
        const sb = ms.addSourceBuffer(codecMime);
        const initResp = await fetch(session.initUrl!, { cache: 'no-store' });
        if (!initResp.ok) throw new Error('Init segment failed');
        const initBuf = await initResp.arrayBuffer();
        await appendBufferAsync(sb, initBuf);

        for (let i = 0; i < session.segmentCount; i += 1) {
          if (aborted) return;
          const segUrl = session.segUrlTemplate!.replace('{index}', String(i));
          const segResp = await fetch(segUrl, { cache: 'no-store' });
          if (!segResp.ok) break;
          const segBuf = await segResp.arrayBuffer();
          await appendBufferAsync(sb, segBuf);
          if (i === 0 && !aborted) {
            setMseReady(true);
            if (isPlayingRef.current) {
              videoEl.play().catch(() => undefined);
            }
          }
        }
        if (!aborted && ms.readyState === 'open' && !sb.updating) {
          ms.endOfStream();
        }
      } catch {
        // Fallback seamlessly to frame-by-frame canvas if MSE codec rejected
        if (!aborted) setUseMse(false);
      }
    };

    ms.addEventListener('sourceopen', () => void onSourceOpen(), { once: true });

    return () => {
      aborted = true;
      try {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
      } catch {
        // ignore
      }
      URL.revokeObjectURL(msUrl);
    };
  }, [session, useMse]);

  const drawFrameToCanvas = (img: HTMLImageElement) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const targetW = img.naturalWidth || canvas.width || 540;
    const targetH = img.naturalHeight || canvas.height || 960;

    const qScale = qualityScaleRef.current;
    if (fitRef.current === 'cover') {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2) * qScale;
      const cw = Math.max(1, Math.round(rect.width * dpr));
      const ch = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      const scale = Math.max(cw / targetW, ch / targetH);
      const dw = targetW * scale;
      const dh = targetH * scale;
      const dx = (cw - dw) / 2;
      const dy = (ch - dh) / 2;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(img, dx, dy, dw, dh);
    } else {
      const outW = Math.max(160, Math.round(targetW * qScale));
      const outH = Math.max(160, Math.round(targetH * qScale));
      if (canvas.width !== outW || canvas.height !== outH) {
        canvas.width = outW;
        canvas.height = outH;
      }
      ctx.drawImage(img, 0, 0, outW, outH);
    }
  };

  const ensureFrameLoaded = (active: ProtectedPlaybackSession, idx: number, drawOnLoad = false) => {
    if (cacheRef.current.has(idx)) {
      const cached = cacheRef.current.get(idx)!;
      cacheRef.current.delete(idx);
      cacheRef.current.set(idx, cached);
      return cached;
    }
    if (loadingRef.current.has(idx)) return null;
    loadingRef.current.add(idx);

    const url = active.frameUrlTemplate.replace('{index}', String(idx));
    const img = new Image();
    img.decoding = 'async';
    img.draggable = false;
    img.onload = () => {
      loadingRef.current.delete(idx);
      if (sessionRef.current?.token !== active.token) return;
      cacheRef.current.set(idx, img);
      while (cacheRef.current.size > MAX_CACHE_FRAMES) {
        const oldest = cacheRef.current.keys().next().value;
        if (oldest === undefined) break;
        cacheRef.current.delete(oldest);
      }
      const targetNow = resolveFrameIndex(
        controlledTimeRef.current ?? internalTimeRef.current,
        active.fps,
        active.framesCount
      );
      if (drawOnLoad || lastDrawnFrameRef.current === 0 || idx === targetNow) {
        lastDrawnFrameRef.current = idx;
        drawFrameToCanvas(img);
        setFirstFrameReady(true);
      }
    };
    img.onerror = () => {
      loadingRef.current.delete(idx);
    };
    img.src = url;
    return null;
  };

  // Sync separated audio track volume & mute
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = muted;
    audio.volume = Math.max(0, Math.min(1, volume));
  }, [muted, volume, session]);

  // Sync separated audio + MSE video play/pause
  useEffect(() => {
    if (!session) return;
    const audio = audioRef.current;
    const vid = mseVideoRef.current;

    if (isPlaying) {
      wallStartRef.current = {
        wallMs: performance.now(),
        mediaSec: controlledTimeRef.current ?? internalTimeRef.current,
      };
      if (audio && session.hasAudio) {
        if (
          controlledTimeRef.current !== undefined &&
          Math.abs(audio.currentTime - controlledTimeRef.current) > 0.6
        ) {
          audio.currentTime = Math.max(0, Math.min(session.durationSec, controlledTimeRef.current));
        }
        if (audio.paused) {
          audio.play().catch(() => undefined);
        }
      }
      if (vid && useMse && mseReady) {
        if (
          controlledTimeRef.current !== undefined &&
          Math.abs(vid.currentTime - controlledTimeRef.current) > 0.6
        ) {
          try {
            vid.currentTime = Math.max(0, Math.min(session.durationSec, controlledTimeRef.current));
          } catch {
            // wait until buffered
          }
        }
        if (vid.paused) {
          vid.play().catch(() => undefined);
        }
      }
    } else {
      if (audio && !audio.paused) audio.pause();
      if (vid && !vid.paused) vid.pause();
    }
  }, [isPlaying, session, useMse, mseReady]);

  // Respond to controlled seeks (Watch mode) without stalling active MSE playback
  useEffect(() => {
    if (!session || currentTimeSec === undefined) return;
    const audio = audioRef.current;
    const vid = mseVideoRef.current;
    const driftThreshold = isPlayingRef.current ? 0.85 : 0.25;

    if (audio && session.hasAudio) {
      if (Math.abs(audio.currentTime - currentTimeSec) > driftThreshold) {
        audio.currentTime = Math.max(0, Math.min(session.durationSec, currentTimeSec));
      }
      if (isPlayingRef.current && audio.paused) {
        audio.play().catch(() => undefined);
      }
    }
    if (vid && useMse) {
      if (Math.abs(vid.currentTime - currentTimeSec) > driftThreshold) {
        try {
          vid.currentTime = Math.max(0, Math.min(session.durationSec, currentTimeSec));
        } catch {
          // ignore unbuffered seek until next segment appends
        }
      }
      if (isPlayingRef.current && mseReady && vid.paused) {
        vid.play().catch(() => undefined);
      }
    }
    internalTimeRef.current = currentTimeSec;
    if (!useMse) {
      const idx = resolveFrameIndex(currentTimeSec, session.fps, session.framesCount);
      const cached = ensureFrameLoaded(session, idx, true);
      if (cached && idx !== lastDrawnFrameRef.current) {
        lastDrawnFrameRef.current = idx;
        drawFrameToCanvas(cached);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTimeSec, session, useMse, mseReady]);

  // Main animation / frame-render & Reels time update loop
  useEffect(() => {
    if (!session) return;

    if (!useMse) {
      const initialPrefetch = computePrefetchWindow(1, session.framesCount, 18);
      for (const fIdx of initialPrefetch) {
        ensureFrameLoaded(session, fIdx, fIdx === 1);
      }
    }

    let rafId = 0;
    const renderLoop = () => {
      const active = sessionRef.current;
      if (!active) return;

      let nowSec = internalTimeRef.current;
      if (controlledTimeRef.current !== undefined) {
        nowSec = controlledTimeRef.current;
      } else if (isPlayingRef.current) {
        const vid = mseVideoRef.current;
        const audio = audioRef.current;
        if (useMse && vid && !vid.paused && vid.readyState >= 2) {
          nowSec = vid.currentTime;
        } else if (audio && active.hasAudio && !audio.paused && audio.readyState >= 2) {
          nowSec = audio.currentTime;
        } else {
          const elapsed =
            ((performance.now() - wallStartRef.current.wallMs) / 1000) * playbackRateRef.current;
          nowSec = wallStartRef.current.mediaSec + elapsed;
        }
        if (nowSec >= active.durationSec) {
          if (loopRef.current) {
            nowSec = 0;
            wallStartRef.current = { wallMs: performance.now(), mediaSec: 0 };
            if (vid && useMse) {
              vid.currentTime = 0;
              vid.play().catch(() => undefined);
            }
            if (audio && active.hasAudio) {
              audio.currentTime = 0;
              audio.play().catch(() => undefined);
            }
          } else {
            nowSec = active.durationSec;
          }
        }
        internalTimeRef.current = nowSec;
        onTimeUpdateRef.current?.(nowSec, active.durationSec);
      }

      if (!useMse) {
        const frameIdx = resolveFrameIndex(nowSec, active.fps, active.framesCount);
        const cached = cacheRef.current.get(frameIdx);
        if (cached && frameIdx !== lastDrawnFrameRef.current) {
          lastDrawnFrameRef.current = frameIdx;
          drawFrameToCanvas(cached);
        }

        const windowFrames = computePrefetchWindow(frameIdx, active.framesCount, 18);
        for (const fIdx of windowFrames) {
          if (!cacheRef.current.has(fIdx)) {
            ensureFrameLoaded(active, fIdx, false);
          }
        }
      }

      rafId = requestAnimationFrame(renderLoop);
    };

    rafId = requestAnimationFrame(renderLoop);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, useMse]);

  return (
    <div
      className={`relative h-full w-full select-none overflow-hidden bg-black ${className}`}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      onClick={onTogglePlay}
    >
      {/* Hidden separated audio track */}
      {session?.hasAudio && session.audioPlayUrl && (
        <audio
          ref={audioRef}
          src={session.audioPlayUrl}
          preload="auto"
          loop={loop}
          muted={muted}
          controlsList="nodownload"
          className="hidden"
        />
      )}

      {/* Poster backdrop while protected stream initializes */}
      {posterUrl && (!session || (useMse ? !mseReady : !firstFrameReady)) && (
        <img
          src={resolveApiUrl(posterUrl)}
          alt=""
          draggable={false}
          aria-hidden="true"
          className={`absolute inset-0 h-full w-full ${
            fit === 'cover' ? 'object-cover' : 'object-contain'
          }`}
        />
      )}

      {/* Smooth hardware-decoded MSE video element (for tokenized chunks) OR Frame Canvas */}
      {useMse ? (
        <video
          ref={mseVideoRef}
          muted
          playsInline
          loop={loop}
          disablePictureInPicture
          controlsList="nodownload noplaybackrate"
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          onCanPlay={(e) => {
            if (isPlayingRef.current && e.currentTarget.paused) {
              e.currentTarget.play().catch(() => undefined);
            }
          }}
          className={`h-full w-full ${fit === 'cover' ? 'object-cover' : 'object-contain'}`}
        />
      ) : (
        <canvas
          ref={canvasRef}
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          className={`h-full w-full ${fit === 'cover' ? 'object-cover' : 'object-contain'}`}
        />
      )}

      {/* Anti-drag / anti-right-click shield */}
      <div
        aria-hidden="true"
        onContextMenu={(e) => e.preventDefault()}
        onDragStart={(e) => e.preventDefault()}
        className="absolute inset-0"
      />

      {!session && !error && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35">
          <Loader2 className="h-6 w-6 animate-spin text-white/90" aria-hidden="true" />
        </div>
      )}

      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 px-4 text-center text-xs text-red-200">
          {error}
        </div>
      )}
    </div>
  );
}
