import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Search,
  ArrowLeft,
  Download,
  Loader2,
  AlertCircle,
  LogIn,
  LogOut,
  Volume2,
  CloudCheck,
  Wand2,
  X,
  Play,
  Globe,
  Lock,
} from 'lucide-react';
import { auth } from './firebase';
import {
  DEFAULT_MIX_SETTINGS,
  TARGET_LANGUAGES,
  VOICE_PRESETS,
  type AudioViewMode,
  type ChunkProgress,
  type DubSegment,
  type MixSettings,
  type ProjectSummary,
  type Speaker,
  type TargetLanguage,
} from './types/dubbing';
import {
  computeDuckingGain,
  computePlaybackRate,
  findActiveSegments,
  formatTimecode,
  shouldSynthesizeSegment,
} from './utils/dubbingLogic';
import {
  arrayBufferToBase64,
  computeBufferRms,
  decodeBase64WavBuffer,
  decodeVideoAudio,
  sliceAudioBufferTo16kWavBase64,
} from './utils/audioProcessor';
import { buildDemoAmbientBuffer } from './utils/demoSample';
import { CATALOG_ITEMS, type CatalogItem } from './utils/catalogData';
import {
  RealtimeSfxEngine,
  mapSoundLabelToSfxPreset,
  type OneShotSfxId,
  type SfxPresetId,
} from './utils/sfxEngine';
import {
  listMyBookmarks,
  listMyVideos,
  listPublicVideos,
  logOut,
  saveVideoToFirebase,
  signInWithGoogle,
  toggleBookmarkVideo,
  toggleLikeVideo,
  type SavedVideoRecord,
} from './services/firebaseService';
import {
  deleteLibraryVideoById,
  fetchCatalogDubCache,
  fetchLibraryVideos,
  fetchSavedDub,
  saveCatalogDubCache,
  saveVideoDub,
  updateLibraryVideoMeta,
  uploadVideoToLibrary,
  type LibraryUploadProgress,
} from './services/libraryClient';
import { subscribeRealtimeEvents } from './services/wsClient';
import { assignDistinctCharacterVoices, normalizeRecommendedSfx } from './utils/autoDubEngine';
import { formatBytes, type ServerVideoRecord } from './utils/libraryFormat';
import {
  CatalogHomeView,
  type HomeFilterTab,
  type UnifiedVideoCard,
} from './components/CatalogHomeView';
import { LibraryView } from './components/LibraryView';
import { ReelsFeedView } from './components/ReelsFeedView';
import {
  SystemVideoPlayer,
  type ImportedMediaResult,
} from './components/SystemVideoPlayer';
import { shouldAutoUseUniversalEngine } from './utils/mediaCompat';
import { UploadModal, type UploadSubmission } from './components/UploadModal';
import { SfxPanel } from './components/SfxPanel';
import { SpeakerCastBar } from './components/SpeakerCastBar';
import { TimelinePanel } from './components/TimelinePanel';
import { ScriptInspector } from './components/ScriptInspector';
import { MixControlsDrawer } from './components/MixControlsDrawer';
import { ExportModal } from './components/ExportModal';
import { BottomTaskBar } from './components/BottomTaskBar';
import { MiniPlayerBar } from './components/MiniPlayerBar';
import { ProtectedVideoCanvas } from './components/ProtectedVideoCanvas';
import { WatchControlsBar } from './components/WatchControlsBar';
import {
  VIDEO_QUALITY_OPTIONS,
  type VideoQualityId,
} from './components/PlayerSettingsMenu';

type AppRoute = 'home' | 'reels' | 'library' | 'player' | 'watch';
type WatchPanelTab = 'script' | 'voices' | 'sfx' | 'mix';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const [route, setRoute] = useState<AppRoute>('home');
  const [homeFilter, setHomeFilter] = useState<HomeFilterTab>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [reelsStartId, setReelsStartId] = useState<string | undefined>(undefined);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [serverUploadProgress, setServerUploadProgress] = useState<LibraryUploadProgress | null>(
    null
  );
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [serverVideos, setServerVideos] = useState<ServerVideoRecord[]>([]);

  // Firebase lists
  const [publicUploads, setPublicUploads] = useState<SavedVideoRecord[]>([]);
  const [myUploads, setMyUploads] = useState<SavedVideoRecord[]>([]);
  const [bookmarks, setBookmarks] = useState<Set<string>>(new Set());
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());

  // Dubbing & Player state
  const [selectedLanguage, setSelectedLanguage] = useState<TargetLanguage>(TARGET_LANGUAGES[0]);
  const [mix, setMix] = useState<MixSettings>(DEFAULT_MIX_SETTINGS);
  const [viewMode, setViewMode] = useState<AudioViewMode>('side_by_side');
  const [aspectMode, setAspectMode] = useState<'16:9' | '9:16'>('9:16');
  const [watchTab, setWatchTab] = useState<WatchPanelTab>('script');
  const [showExportModal, setShowExportModal] = useState(false);

  const [activeProject, setActiveProject] = useState<ProjectSummary | null>(null);
  const [activePosterUrl, setActivePosterUrl] = useState<string>(CATALOG_ITEMS[0].posterUrl);
  const [activeTitle, setActiveTitle] = useState<string>('');
  const [activeCategory, setActiveCategory] = useState<'movie' | 'kdrama' | 'short' | 'upload'>('kdrama');
  const [activeFirebaseId, setActiveFirebaseId] = useState<string | null>(null);
  const [activeServerId, setActiveServerId] = useState<string | null>(null);
  const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
  const [activeLocalFile, setActiveLocalFile] = useState<File | null>(null);
  const [universalSession, setUniversalSession] = useState<ImportedMediaResult | null>(null);
  const [convertingInWatch, setConvertingInWatch] = useState(false);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [segments, setSegments] = useState<DubSegment[]>([]);
  const [chunks, setChunks] = useState<ChunkProgress[]>([]);

  // Real-time background sound effect engine
  const [sfxPreset, setSfxPreset] = useState<SfxPresetId>('none');
  const [sfxVolume, setSfxVolume] = useState<number>(0.32);
  const sfxEngineRef = useRef<RealtimeSfxEngine | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [processingLabel, setProcessingLabel] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [busySpeakerIds, setBusySpeakerIds] = useState<Set<string>>(new Set());

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [playerVolume, setPlayerVolume] = useState(1);
  const [playerMuted, setPlayerMuted] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [videoQuality, setVideoQuality] = useState<VideoQualityId>('auto');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playerHudVisible, setPlayerHudVisible] = useState(true);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const hudTimerRef = useRef<number | null>(null);
  const watchStageRef = useRef<HTMLDivElement>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const masterCompressorRef = useRef<DynamicsCompressorNode | null>(null);
  const originalBufferRef = useRef<AudioBuffer | null>(null);
  const originalSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const originalGainRef = useRef<GainNode | null>(null);
  const dubBuffersRef = useRef<Map<string, AudioBuffer>>(new Map());
  const activeDubSourcesRef = useRef<Map<string, AudioBufferSourceNode>>(new Map());
  const scheduledSegIdsRef = useRef<Set<string>>(new Set());
  const previewAudioElRef = useRef<HTMLAudioElement | null>(null);
  const playLoopRef = useRef<number | null>(null);
  const playAnchorRef = useRef<{ wallMs: number; mediaSec: number }>({ wallMs: 0, mediaSec: 0 });
  const runIdRef = useRef<number>(0);

  const segmentsRef = useRef<DubSegment[]>(segments);
  const mixRef = useRef<MixSettings>(mix);
  const viewModeRef = useRef<AudioViewMode>(viewMode);
  const projectRef = useRef<ProjectSummary | null>(activeProject);
  const speakersRef = useRef<Speaker[]>(speakers);
  const currentTimeRef = useRef<number>(currentTimeSec);
  const playbackSpeedRef = useRef<number>(playbackSpeed);
  const playerVolumeRef = useRef<number>(playerVolume);
  const playerMutedRef = useRef<boolean>(playerMuted);

  useEffect(() => {
    segmentsRef.current = segments;
  }, [segments]);
  useEffect(() => {
    mixRef.current = mix;
  }, [mix]);
  useEffect(() => {
    const prevSpeed = playbackSpeedRef.current;
    playbackSpeedRef.current = playbackSpeed;
    playerVolumeRef.current = playerVolume;
    playerMutedRef.current = playerMuted;
    viewModeRef.current = viewMode;
    if (prevSpeed !== playbackSpeed) {
      playAnchorRef.current = {
        wallMs: performance.now(),
        mediaSec: currentTimeRef.current,
      };
    }
    const volMult = playerMuted ? 0 : playerVolume;
    const isOrigOnly = viewMode === 'original';
    if (originalSourceRef.current) {
      try {
        originalSourceRef.current.playbackRate.value = playbackSpeed;
      } catch {
        // ignore if source already stopped
      }
    }
    if (originalGainRef.current && audioCtxRef.current) {
      const baseGain = isOrigOnly
        ? mixRef.current.originalVolume
        : computeDuckingGain(currentTimeRef.current, segmentsRef.current, mixRef.current);
      originalGainRef.current.gain.setTargetAtTime(
        baseGain * volMult,
        audioCtxRef.current.currentTime,
        0.03
      );
    }
    if (videoRef.current && projectRef.current && !projectRef.current.isDemoSample) {
      videoRef.current.muted = playerMuted || (!isOrigOnly && Boolean(originalBufferRef.current));
      if (isOrigOnly) {
        videoRef.current.volume = Math.max(0, Math.min(1, mixRef.current.originalVolume * volMult));
      }
      videoRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed, playerMuted, playerVolume, viewMode]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);
  useEffect(() => {
    projectRef.current = activeProject;
  }, [activeProject]);
  useEffect(() => {
    speakersRef.current = speakers;
  }, [speakers]);
  const videoObjectUrlRef = useRef<string | null>(videoObjectUrl);
  const attachFileInputRef = useRef<HTMLInputElement>(null);
  const activeFirebaseRef = useRef<SavedVideoRecord | null>(null);
  const activeServerRef = useRef<ServerVideoRecord | null>(null);
  useEffect(() => {
    videoObjectUrlRef.current = videoObjectUrl;
  }, [videoObjectUrl]);

  useEffect(() => {
    currentTimeRef.current = currentTimeSec;
  }, [currentTimeSec]);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Load persistent app-server saved videos on mount & sync live over /ws WebSocket
  useEffect(() => {
    const refreshLibrary = () => {
      fetchLibraryVideos()
        .then((rows) => setServerVideos(rows))
        .catch(() => undefined);
    };
    refreshLibrary();
    const unsub = subscribeRealtimeEvents((ev) => {
      if (ev.type === 'library:updated' || ev.type === 'dub:ready') {
        refreshLibrary();
      }
    });
    return unsub;
  }, []);

  // Auto-hide player controls after 2.4s while playing so ONLY video & captions stay visible
  const wakePlayerHud = useCallback(() => {
    setPlayerHudVisible(true);
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    if (isPlaying && !settingsMenuOpen) {
      hudTimerRef.current = window.setTimeout(() => {
        setPlayerHudVisible(false);
      }, 2400);
    }
  }, [isPlaying, settingsMenuOpen]);

  useEffect(() => {
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    if (!isPlaying || settingsMenuOpen || route !== 'watch') {
      setPlayerHudVisible(true);
      return;
    }
    setPlayerHudVisible(true);
    hudTimerRef.current = window.setTimeout(() => {
      setPlayerHudVisible(false);
    }, 2400);
    return () => {
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
    };
  }, [isPlaying, settingsMenuOpen, route]);

  // Load public catalog uploads from Firebase (anyone can read public videos)
  useEffect(() => {
    if (!authReady) return;
    listPublicVideos()
      .then((rows) => setPublicUploads(rows))
      .catch(() => {
        // Public catalog remains usable even if Firestore has no uploads yet
      });
  }, [authReady]);

  // Load owner's private uploads + bookmarks once signed in
  useEffect(() => {
    if (!authReady || !user) {
      setMyUploads([]);
      setBookmarks(new Set());
      return;
    }
    listMyVideos(user.uid)
      .then((rows) => setMyUploads(rows))
      .catch(() => undefined);
    listMyBookmarks(user.uid)
      .then((set) => setBookmarks(set))
      .catch(() => undefined);
  }, [authReady, user]);

  // Initialize SFX engine
  useEffect(() => {
    sfxEngineRef.current = new RealtimeSfxEngine();
    return () => {
      sfxEngineRef.current?.dispose();
      sfxEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    sfxEngineRef.current?.setVolume(sfxVolume);
  }, [sfxVolume]);

  const [sfxPreviewActive, setSfxPreviewActive] = useState(false);

  useEffect(() => {
    if (route === 'watch' && (isPlaying || sfxPreviewActive) && sfxPreset !== 'none') {
      sfxEngineRef.current?.startBed(sfxPreset);
    } else if (route === 'reels' && sfxPreset !== 'none') {
      sfxEngineRef.current?.startBed(sfxPreset);
    } else {
      sfxEngineRef.current?.stopBed();
    }
  }, [sfxPreset, isPlaying, route, sfxPreviewActive]);

  useEffect(() => {
    if (route !== 'watch') {
      setSfxPreviewActive(false);
    }
  }, [route]);

  const speakersById = useMemo(
    () => new Map(speakers.map((s) => [s.id, s])),
    [speakers]
  );

  const activeSegments = useMemo(
    () => findActiveSegments(segments, currentTimeSec),
    [segments, currentTimeSec]
  );
  const activeSegmentIds = useMemo(
    () => new Set(activeSegments.map((s) => s.id)),
    [activeSegments]
  );
  const activeCaptionSegments = useMemo(
    () => activeSegments.filter((s) => s.kind !== 'sfx_ambience'),
    [activeSegments]
  );

  const reelCards = useMemo<UnifiedVideoCard[]>(() => {
    const cards: UnifiedVideoCard[] = serverVideos
      .filter((vid) => vid.visibility !== 'private')
      .map((vid) => ({
        id: `srv-${vid.id}`,
        title: vid.title,
        synopsis: vid.description || `${formatBytes(vid.sizeBytes)} · Saved on server`,
        category: vid.category,
        metaLine: `${vid.targetLanguage} auto-dub`,
        sourceLanguage: vid.sourceLanguage,
        posterUrl: vid.posterUrl || CATALOG_ITEMS[2].posterUrl,
        aspectRatio: vid.aspectRatio,
        sfxPreset: vid.sfxPreset || 'none',
        isFirebase: false,
        isServer: true,
        serverRef: vid,
      }));
    for (const item of CATALOG_ITEMS) {
      cards.push({
        id: item.id,
        title: item.title,
        synopsis: item.synopsis,
        category: item.category,
        metaLine: `${item.year} · ${item.rating}`,
        sourceLanguage: item.sourceLanguage,
        posterUrl: item.posterUrl,
        aspectRatio: item.aspectRatio,
        sfxPreset: item.sfxPreset,
        isFirebase: false,
        catalogRef: item,
      });
    }
    for (const rec of publicUploads) {
      cards.push({
        id: rec.id,
        title: rec.title,
        synopsis: rec.description || '',
        category: rec.category,
        metaLine: rec.ownerName,
        sourceLanguage: rec.sourceLanguage,
        posterUrl: rec.posterUrl || CATALOG_ITEMS[2].posterUrl,
        aspectRatio: rec.aspectRatio,
        sfxPreset: rec.sfxPreset || 'none',
        isFirebase: true,
        firebaseRef: rec,
      });
    }
    return cards;
  }, [publicUploads, serverVideos]);

  const getAudioContext = useCallback((): AudioContext => {
    if (!audioCtxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 18;
      compressor.ratio.value = 3.5;
      compressor.attack.value = 0.01;
      compressor.release.value = 0.16;
      compressor.connect(ctx.destination);
      audioCtxRef.current = ctx;
      masterCompressorRef.current = compressor;
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => undefined);
    }
    return audioCtxRef.current;
  }, []);

  const stopAllAudioSources = useCallback(() => {
    if (playLoopRef.current !== null) {
      cancelAnimationFrame(playLoopRef.current);
      playLoopRef.current = null;
    }
    if (originalSourceRef.current) {
      try {
        originalSourceRef.current.stop();
      } catch {
        // stopped
      }
      originalSourceRef.current.disconnect();
      originalSourceRef.current = null;
    }
    for (const src of activeDubSourcesRef.current.values()) {
      try {
        src.stop();
      } catch {
        // stopped
      }
      src.disconnect();
    }
    activeDubSourcesRef.current.clear();
    scheduledSegIdsRef.current.clear();
    if (previewAudioElRef.current) {
      try {
        previewAudioElRef.current.pause();
        previewAudioElRef.current.currentTime = 0;
      } catch {
        // stopped
      }
      previewAudioElRef.current = null;
    }
    sfxEngineRef.current?.stopBed();
    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
  }, []);

  // Unmount-only cleanup so changing videoObjectUrl never closes the AudioContext.
  useEffect(() => {
    return () => {
      stopAllAudioSources();
      if (videoObjectUrlRef.current && videoObjectUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(videoObjectUrlRef.current);
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
        masterCompressorRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSignIn = useCallback(async () => {
    try {
      const signed = await signInWithGoogle();
      setUser(signed);
      setSaveNotice(`Signed in as ${signed.displayName || 'Onshort viewer'}`);
      setTimeout(() => setSaveNotice(null), 3500);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Google sign-in could not complete.');
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    await logOut();
    setUser(null);
    setSaveNotice('Signed out');
    setTimeout(() => setSaveNotice(null), 2500);
  }, []);

  const handleToggleBookmark = useCallback(
    async (item: UnifiedVideoCard) => {
      setBookmarks((prev) => {
        const next = new Set(prev);
        if (next.has(item.id)) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
      if (!user) {
        setSaveNotice('Saved locally — sign in with Google to sync My List to Firebase.');
        setTimeout(() => setSaveNotice(null), 3500);
        return;
      }
      const willSave = !bookmarks.has(item.id);
      try {
        await toggleBookmarkVideo(user.uid, item.id, item.title, item.category, willSave);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Could not update My List.');
      }
    },
    [bookmarks, user]
  );

  const handleToggleLike = useCallback(
    async (item: UnifiedVideoCard) => {
      const willLike = !likedIds.has(item.id);
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (willLike) next.add(item.id);
        else next.delete(item.id);
        return next;
      });
      if (user && item.isFirebase) {
        try {
          await toggleLikeVideo(user.uid, item.id, willLike);
        } catch {
          // Local like state still updates cleanly
        }
      }
    },
    [likedIds, user]
  );

  const synthesizeOneSegment = useCallback(
    async (
      seg: DubSegment,
      speaker: Speaker,
      lang: TargetLanguage,
      animalDubMode: MixSettings['animalDubMode'],
      syncFit: boolean
    ): Promise<DubSegment> => {
      const text = seg.translatedText.trim();
      if (!text) return seg;

      const voice = speaker.customVoice || VOICE_PRESETS[speaker.activeProfile].geminiVoice;
      const resp = await fetch('/api/dub/synthesize-segment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          profile: speaker.activeProfile,
          voice,
          bcp47: lang.bcp47,
          emotion: seg.emotion,
          energy: seg.energy,
          customStyle: speaker.customStyle || '',
          kind: seg.kind,
          animalDubMode,
        }),
      });

      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload?.error || `TTS synthesis failed (${resp.status})`);
      }

      const ctx = getAudioContext();
      const decoded = await decodeBase64WavBuffer(ctx, payload.audioBase64);
      dubBuffersRef.current.set(seg.id, decoded);

      const rms = computeBufferRms(decoded);
      const targetWindow = Math.max(0.4, seg.endSec - seg.startSec);
      const playbackRate = computePlaybackRate(decoded.duration, targetWindow, syncFit);

      return {
        ...seg,
        audioBase64: payload.audioBase64,
        audioCacheKey: typeof payload.audioCacheKey === 'string' ? payload.audioCacheKey : seg.audioCacheKey,
        audioMimeType: payload.mimeType || 'audio/wav',
        synthesizedDurationSec: decoded.duration,
        synthesizedProfile: speaker.activeProfile,
        playbackRate,
        rmsGain: rms > 0.008 ? Number(Math.max(0.5, Math.min(1.9, 0.14 / rms)).toFixed(3)) : 1.0,
        status: 'ready',
        errorMessage: undefined,
      };
    },
    [getAudioContext]
  );

  const handlePreviewSegment = useCallback(
    async (segmentId: string) => {
      const seg = segmentsRef.current.find((s) => s.id === segmentId);
      if (!seg) return;

      if (previewAudioElRef.current) {
        try {
          previewAudioElRef.current.pause();
        } catch {
          // stopped
        }
        previewAudioElRef.current = null;
      }

      const buf = dubBuffersRef.current.get(segmentId);
      if (buf) {
        const ctx = getAudioContext();
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => undefined);
        }
        if (ctx.state === 'running') {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          const targetWindow = Math.max(0.4, seg.endSec - seg.startSec);
          src.playbackRate.value = computePlaybackRate(
            buf.duration,
            targetWindow,
            mixRef.current.syncRateFitting
          );
          const gain = ctx.createGain();
          const rmsGain = mixRef.current.normalizeLoudness ? seg.rmsGain ?? 1.0 : 1.0;
          gain.gain.value = Math.min(1.9, mixRef.current.dubVolume * rmsGain);
          src.connect(gain);
          gain.connect(masterCompressorRef.current || ctx.destination);
          src.start();
          return;
        }
      }

      // Reliable HTML5 <audio> fallback when AudioContext stays suspended or buffer wasn't decoded yet
      if (seg.audioBase64) {
        try {
          const audioEl = new Audio(
            `data:${seg.audioMimeType || 'audio/wav'};base64,${seg.audioBase64}`
          );
          audioEl.volume = Math.max(0, Math.min(1, mixRef.current.dubVolume));
          const targetWindow = Math.max(0.4, seg.endSec - seg.startSec);
          if (seg.synthesizedDurationSec) {
            audioEl.playbackRate = computePlaybackRate(
              seg.synthesizedDurationSec,
              targetWindow,
              mixRef.current.syncRateFitting
            );
          }
          previewAudioElRef.current = audioEl;
          await audioEl.play();
        } catch (err) {
          setErrorBanner(
            err instanceof Error
              ? `Browser blocked audio playback: ${err.message}`
              : 'Tap anywhere on the player and press Play again to enable audio.'
          );
        }
      }
    },
    [getAudioContext]
  );

  const startPlayback = useCallback(
    async (fromSec: number) => {
      const proj = projectRef.current;
      if (!proj) return;
      stopAllAudioSources();

      const ctx = getAudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }
      const startAt = Math.max(0, Math.min(proj.durationSec - 0.05, fromSec));
      playAnchorRef.current = { wallMs: performance.now(), mediaSec: startAt };
      setCurrentTimeSec(startAt);
      setIsPlaying(true);

      // Start real-time background sound effect bed immediately
      if (sfxPreset !== 'none') {
        sfxEngineRef.current?.startBed(sfxPreset);
      }

      if (videoRef.current && !proj.isDemoSample) {
        videoRef.current.currentTime = startAt;
        videoRef.current.playbackRate = playbackSpeedRef.current;
        const origMode = viewModeRef.current === 'original';
        const volMult = playerMutedRef.current ? 0 : playerVolumeRef.current;
        videoRef.current.muted = playerMutedRef.current || (!origMode && Boolean(originalBufferRef.current));
        const baseVol = origMode
          ? mixRef.current.originalVolume
          : computeDuckingGain(startAt, segmentsRef.current, mixRef.current);
        videoRef.current.volume = Math.max(0, Math.min(1, baseVol * volMult));
        videoRef.current.play().catch(() => undefined);
      }

      if (originalBufferRef.current) {
        const origSrc = ctx.createBufferSource();
        origSrc.buffer = originalBufferRef.current;
        origSrc.playbackRate.value = playbackSpeedRef.current;
        const origGain = ctx.createGain();
        const volMult = playerMutedRef.current ? 0 : playerVolumeRef.current;
        const initialGain =
          (viewModeRef.current === 'original'
            ? mixRef.current.originalVolume
            : computeDuckingGain(startAt, segmentsRef.current, mixRef.current)) * volMult;
        origGain.gain.setValueAtTime(initialGain, ctx.currentTime);
        origSrc.connect(origGain);
        origGain.connect(masterCompressorRef.current || ctx.destination);
        origSrc.start(0, startAt);
        originalSourceRef.current = origSrc;
        originalGainRef.current = origGain;
      }

      const tick = () => {
        const activeProj = projectRef.current;
        if (!activeProj) return;
        const elapsedSec =
          ((performance.now() - playAnchorRef.current.wallMs) / 1000) * playbackSpeedRef.current;
        const nowMedia =
          videoRef.current && !activeProj.isDemoSample && !videoRef.current.paused
            ? videoRef.current.currentTime
            : playAnchorRef.current.mediaSec + elapsedSec;

        if (nowMedia >= activeProj.durationSec) {
          stopAllAudioSources();
          setIsPlaying(false);
          setCurrentTimeSec(0);
          return;
        }

        setCurrentTimeSec(nowMedia);

        const activeMix = mixRef.current;
        const isOrigOnly = viewModeRef.current === 'original';
        const volMult = playerMutedRef.current ? 0 : playerVolumeRef.current;
        const targetDuck = isOrigOnly
          ? activeMix.originalVolume
          : computeDuckingGain(nowMedia, segmentsRef.current, activeMix);

        if (originalGainRef.current && audioCtxRef.current) {
          originalGainRef.current.gain.setTargetAtTime(
            targetDuck * volMult,
            audioCtxRef.current.currentTime,
            0.05
          );
        }
        if (videoRef.current && !activeProj.isDemoSample) {
          videoRef.current.muted =
            playerMutedRef.current || (!isOrigOnly && Boolean(originalBufferRef.current));
          videoRef.current.volume = Math.max(0, Math.min(1, targetDuck * volMult));
        }

        if (!isOrigOnly) {
          for (const seg of segmentsRef.current) {
            if (!shouldSynthesizeSegment(seg, activeMix.animalDubMode)) continue;
            if (scheduledSegIdsRef.current.has(seg.id)) continue;
            const buf = dubBuffersRef.current.get(seg.id);
            if (!buf) continue;

            if (nowMedia >= seg.startSec - 0.12 && nowMedia < seg.endSec - 0.05) {
              scheduledSegIdsRef.current.add(seg.id);
              const offsetSec = Math.max(0, nowMedia - seg.startSec);
              const src = ctx.createBufferSource();
              src.buffer = buf;
              const targetWindow = Math.max(0.4, seg.endSec - seg.startSec);
              const rate = computePlaybackRate(
                buf.duration,
                targetWindow,
                activeMix.syncRateFitting
              );
              src.playbackRate.value = rate * playbackSpeedRef.current;

              const gainNode = ctx.createGain();
              const rmsMult = activeMix.normalizeLoudness ? seg.rmsGain ?? 1.0 : 1.0;
              gainNode.gain.value = Math.min(1.9, activeMix.dubVolume * rmsMult * volMult);
              src.connect(gainNode);
              gainNode.connect(masterCompressorRef.current || ctx.destination);

              const scaledOffset = offsetSec * rate;
              if (scaledOffset < buf.duration - 0.05) {
                src.start(0, scaledOffset);
                activeDubSourcesRef.current.set(seg.id, src);
                src.onended = () => {
                  activeDubSourcesRef.current.delete(seg.id);
                };
              }
            }
          }
        }

        playLoopRef.current = requestAnimationFrame(tick);
      };

      playLoopRef.current = requestAnimationFrame(tick);
    },
    [getAudioContext, sfxPreset, stopAllAudioSources]
  );

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      stopAllAudioSources();
      setIsPlaying(false);
    } else {
      const startAt =
        activeProject && currentTimeRef.current >= activeProject.durationSec - 0.2
          ? 0
          : currentTimeRef.current;
      startPlayback(startAt);
    }
  }, [activeProject, isPlaying, startPlayback, stopAllAudioSources]);

  const handleSeek = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(0, Math.min(activeProject?.durationSec || 0, timeSec));
      setCurrentTimeSec(clamped);
      if (videoRef.current && activeProject && !activeProject.isDemoSample) {
        videoRef.current.currentTime = clamped;
      }
      if (isPlaying) {
        startPlayback(clamped);
      }
    },
    [activeProject, isPlaying, startPlayback]
  );

  const hydrateDubBundle = useCallback(
    async (
      runId: number,
      bundle: {
        sourceLanguage?: string;
        recommendedSfxPreset?: string;
        speakers?: Speaker[];
        segments?: DubSegment[];
      },
      durationSec: number
    ): Promise<boolean> => {
      const segs = Array.isArray(bundle.segments) ? bundle.segments : [];
      const spks = Array.isArray(bundle.speakers) ? bundle.speakers : [];
      if (segs.length === 0) return false;

      if (bundle.sourceLanguage) {
        setActiveProject((prev) =>
          prev ? { ...prev, sourceLanguage: bundle.sourceLanguage! } : prev
        );
      }
      if (bundle.recommendedSfxPreset) {
        const normSfx = normalizeRecommendedSfx(bundle.recommendedSfxPreset) as SfxPresetId;
        if (normSfx !== 'none') setSfxPreset(normSfx);
      }

      setSpeakers(spks);
      setSegments(segs);
      setSelectedSegmentId(segs[0]?.id || null);

      const ctx = getAudioContext();
      let readyBuffers = 0;
      for (const seg of segs) {
        if (runId !== runIdRef.current) return false;
        if (seg.audioBase64) {
          try {
            const decoded = await decodeBase64WavBuffer(ctx, seg.audioBase64);
            dubBuffersRef.current.set(seg.id, decoded);
            readyBuffers += 1;
          } catch {
            // ignore corrupted wav line
          }
        }
      }
      if (runId !== runIdRef.current) return false;
      setChunks([{ index: 0, startSec: 0, endSec: durationSec, status: 'ready' }]);
      return readyBuffers > 0 || segs.every((s) => s.kind === 'sfx_ambience');
    },
    [getAudioContext]
  );

  const translateAndSynthesizeAll = useCallback(
    async (
      runId: number,
      durationSec: number,
      targetLang: TargetLanguage,
      seedSegments: DubSegment[],
      seedSpeakers: Speaker[],
      animalMode: MixSettings['animalDubMode'],
      syncFit: boolean,
      options?: { autoStartOnFirstReady?: boolean }
    ): Promise<DubSegment[]> => {
      setIsProcessing(true);
      setErrorBanner(null);
      setProcessingLabel(`AI translating dialogue into ${targetLang.name}…`);

      let latestSegments: DubSegment[] = seedSegments;

      try {
        const speakerMap = new Map(seedSpeakers.map((s) => [s.id, s]));
        const items = seedSegments
          .filter((s) => s.kind !== 'sfx_ambience')
          .map((s) => ({
            id: s.id,
            kind: s.kind,
            profile: speakerMap.get(s.speakerId)?.activeProfile || 'Male',
            emotion: s.emotion,
            durationSec: Number((s.endSec - s.startSec).toFixed(2)),
            originalText: s.originalText,
          }));

        const trResp = await fetch('/api/dub/translate-segments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetLanguage: targetLang.name, segments: items }),
        });
        const trData = await trResp.json();
        if (!trResp.ok) throw new Error(trData?.error || 'Translation request failed.');
        if (runId !== runIdRef.current) return latestSegments;

        const trMap = new Map<string, string>();
        for (const item of trData.translations || []) {
          if (item?.id && typeof item.translatedText === 'string') {
            trMap.set(item.id, item.translatedText);
          }
        }

        const updatedSegments: DubSegment[] = seedSegments.map((s) => {
          const translated = trMap.get(s.id) ?? s.translatedText;
          const willSynth = shouldSynthesizeSegment(s, animalMode);
          return {
            ...s,
            translatedText: translated,
            status: willSynth ? 'synthesizing' : 'preserved',
            errorMessage: undefined,
          };
        });
        latestSegments = updatedSegments;
        setSegments(updatedSegments);
        setChunks([{ index: 0, startSec: 0, endSec: durationSec, status: 'synthesizing' }]);

        const toSynth = updatedSegments.filter((s) => shouldSynthesizeSegment(s, animalMode));
        let synthErrorCount = 0;
        let lastSynthError = '';
        let autoStarted = false;
        for (let i = 0; i < toSynth.length; i += 1) {
          if (runId !== runIdRef.current) return latestSegments;
          const targetSeg = toSynth[i];
          const speaker = speakerMap.get(targetSeg.speakerId);
          if (!speaker) continue;
          setProcessingLabel(
            `Generating ${speaker.label} (${speaker.activeProfile}) · ${i + 1}/${toSynth.length}`
          );
          try {
            const synthSeg = await synthesizeOneSegment(
              targetSeg,
              speaker,
              targetLang,
              animalMode,
              syncFit
            );
            if (runId !== runIdRef.current) return latestSegments;
            latestSegments = latestSegments.map((p) => (p.id === synthSeg.id ? synthSeg : p));
            setSegments((prev) => prev.map((p) => (p.id === synthSeg.id ? synthSeg : p)));
            if (options?.autoStartOnFirstReady && !autoStarted) {
              autoStarted = true;
              void startPlayback(0);
            }
          } catch (err) {
            synthErrorCount += 1;
            const msg = err instanceof Error ? err.message : 'Synthesis failed.';
            lastSynthError = msg;
            latestSegments = latestSegments.map((p) =>
              p.id === targetSeg.id ? { ...p, status: 'error', errorMessage: msg } : p
            );
            setSegments((prev) =>
              prev.map((p) =>
                p.id === targetSeg.id ? { ...p, status: 'error', errorMessage: msg } : p
              )
            );
          }
        }
        if (synthErrorCount > 0 && runId === runIdRef.current) {
          setErrorBanner(
            `Voice dubbing failed on ${synthErrorCount}/${toSynth.length} lines: ${lastSynthError}`
          );
        }
        setChunks((prev) => prev.map((c) => ({ ...c, status: 'ready' })));
      } catch (err) {
        if (runId !== runIdRef.current) return latestSegments;
        const msg = err instanceof Error ? err.message : 'Live AI dubbing failed.';
        setErrorBanner(msg);
        setChunks((prev) => prev.map((c) => ({ ...c, status: 'error', error: msg })));
      } finally {
        if (runId === runIdRef.current) {
          setIsProcessing(false);
          setProcessingLabel('');
        }
      }
      return latestSegments;
    },
    [startPlayback, synthesizeOneSegment]
  );

  // Open a catalog Movie / K-Drama / Short inside Watch & Live AI Dub player
  const openCatalogItem = useCallback(
    async (item: CatalogItem, preferVertical: boolean) => {
      stopAllAudioSources();
      getAudioContext();
      const runId = ++runIdRef.current;
      setErrorBanner(null);
      setIsPlaying(false);
      setCurrentTimeSec(0);
      dubBuffersRef.current.clear();

      if (videoObjectUrl && videoObjectUrl.startsWith('blob:')) {
        URL.revokeObjectURL(videoObjectUrl);
      }
      setVideoObjectUrl(null);
      activeFirebaseRef.current = null;
      activeServerRef.current = null;
      setActiveFirebaseId(null);
      setActiveServerId(null);
      setActiveLocalFile(null);
      setUniversalSession(null);
      setConvertingInWatch(false);
      setActiveTitle(item.title);
      setActivePosterUrl(item.posterUrl);
      setActiveCategory(item.category);
      setAspectMode(preferVertical ? '9:16' : item.aspectRatio);
      setSfxPreset(item.sfxPreset);
      setRoute('watch');

      setActiveProject({
        fileName: `${item.id}.mp4`,
        fileSizeBytes: 18_400_000,
        mimeType: 'video/mp4',
        durationSec: item.durationSec,
        isDemoSample: true,
        sourceLanguage: item.sourceLanguage,
      });
      setSpeakers(item.speakers);
      setSegments(item.segments);
      setSelectedSegmentId(item.segments[0]?.id || null);
      setChunks([{ index: 0, startSec: 0, endSec: item.durationSec, status: 'analyzing' }]);

      const { buffer, peaks } = await buildDemoAmbientBuffer();
      if (runId !== runIdRef.current) return;
      originalBufferRef.current = buffer;
      setWaveformPeaks(peaks);

      const cached = await fetchCatalogDubCache(item.id, selectedLanguage.code);
      if (runId !== runIdRef.current) return;
      if (cached && (await hydrateDubBundle(runId, cached, item.durationSec))) {
        return;
      }

      const finalSegs = await translateAndSynthesizeAll(
        runId,
        item.durationSec,
        selectedLanguage,
        item.segments,
        item.speakers,
        mix.animalDubMode,
        mix.syncRateFitting
      );
      if (runId === runIdRef.current && finalSegs.some((s) => s.status === 'ready')) {
        void saveCatalogDubCache(item.id, selectedLanguage.code, {
          targetLanguageCode: selectedLanguage.code,
          targetLanguageName: selectedLanguage.name,
          sourceLanguage: item.sourceLanguage,
          recommendedSfxPreset: item.sfxPreset,
          speakers: item.speakers,
          segments: finalSegs,
        });
      }
    },
    [
      getAudioContext,
      hydrateDubBundle,
      mix.animalDubMode,
      mix.syncRateFitting,
      selectedLanguage,
      stopAllAudioSources,
      translateAndSynthesizeAll,
      videoObjectUrl,
    ]
  );

  const readVideoDuration = (objectUrl: string): Promise<number> =>
    new Promise((resolve) => {
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.src = objectUrl;
      const done = (val: number) => {
        probe.removeAttribute('src');
        resolve(Number.isFinite(val) && val > 0 ? val : 20);
      };
      probe.onloadedmetadata = () => done(probe.duration);
      probe.onerror = () => done(20);
      setTimeout(() => done(20), 4000);
    });

  // Upload video -> save permanently to app server with live XHR progress -> run automatic multi-character AI Auto-Dub + Auto-SFX
  const handleUploadSubmit = useCallback(
    async (
      submission: UploadSubmission,
      preImported?: ImportedMediaResult | null,
      onUploadSaved?: () => void,
      existingServerVideo?: ServerVideoRecord | null
    ) => {
      stopAllAudioSources();
      const runId = ++runIdRef.current;
      setErrorBanner(null);
      setSaveNotice(null);
      setIsPlaying(false);
      setCurrentTimeSec(0);
      dubBuffersRef.current.clear();

      if (videoObjectUrlRef.current && videoObjectUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(videoObjectUrlRef.current);
      }

      const objectUrl = existingServerVideo
        ? null
        : preImported
        ? preImported.streamUrl
        : URL.createObjectURL(submission.file);
      activeFirebaseRef.current = null;
      setActiveFirebaseId(null);
      setActiveLocalFile(existingServerVideo ? null : submission.file);
      setUniversalSession(preImported || null);
      setSfxPreviewActive(false);
      originalBufferRef.current = null;
      setVideoObjectUrl(objectUrl);
      setActiveTitle(submission.title);
      setActiveCategory(existingServerVideo?.category || 'upload');
      setAspectMode(submission.detectedAspect);
      setSelectedLanguage(submission.targetLanguage);
      setSfxPreset('none');
      setActivePosterUrl(existingServerVideo?.posterUrl || CATALOG_ITEMS[0].posterUrl);

      // 1. Save video into the Onshort Protected Frame-by-Frame & Separate-Audio Vault!
      getAudioContext();
      let savedServerVideo: ServerVideoRecord | null = existingServerVideo || null;
      if (!existingServerVideo) {
        try {
          savedServerVideo = await uploadVideoToLibrary(
            submission.file,
            {
              title: submission.title,
              description: '',
              category: submission.detectedAspect === '9:16' ? 'short' : 'upload',
              visibility: 'public',
              aspectRatio: submission.detectedAspect,
              targetLanguage: submission.targetLanguage.name,
              sfxPreset: 'none',
              tags: '',
              ownerName: user?.displayName || 'Onshort User',
            },
            (prog) => setServerUploadProgress(prog)
          );
          setServerVideos((prev) => [
            savedServerVideo!,
            ...prev.filter((v) => v.id !== savedServerVideo!.id),
          ]);
          if (savedServerVideo.posterUrl) {
            setActivePosterUrl(savedServerVideo.posterUrl);
          }
          // Never expose a direct downloadable video URL for vaulted uploads
          setVideoObjectUrl(null);
          setSaveNotice('Video uploaded & published to Onshort.');
          window.setTimeout(() => setSaveNotice(null), 3500);
        } catch (uploadErr) {
          const msg =
            uploadErr instanceof Error
              ? uploadErr.message
              : 'Could not upload video to Onshort server.';
          setErrorBanner(msg);
          throw new Error(msg);
        } finally {
          window.setTimeout(() => setServerUploadProgress(null), 900);
        }
      }

      if (savedServerVideo) {
        activeServerRef.current = savedServerVideo;
        setActiveServerId(savedServerVideo.id);
      } else {
        activeServerRef.current = null;
        setActiveServerId(null);
      }

      // 2. Also sync metadata to Firebase cloud if signed in (non-blocking)
      if (!existingServerVideo && user) {
        void saveVideoToFirebase(user, {
          file: submission.file,
          title: submission.title,
          description: '',
          category: submission.detectedAspect === '9:16' ? 'short' : 'upload',
          visibility: 'public',
          aspectRatio: submission.detectedAspect,
          sourceLanguage: 'Auto-detected',
          targetLanguage: submission.targetLanguage.name,
          sfxPreset: 'none',
          posterUrl: savedServerVideo?.posterUrl || CATALOG_ITEMS[0].posterUrl,
          durationSec: savedServerVideo?.durationSec || 20,
          fileName: submission.file.name,
          fileSizeBytes: submission.file.size,
          tags: '',
        })
          .then((saved) => {
            setActiveFirebaseId(saved.record.id);
            setMyUploads((prev) => [saved.record, ...prev]);
          })
          .catch(() => undefined);
      }

      // Show Watch immediately and close UploadModal while AI Auto-Dub runs live!
      setRoute('watch');
      onUploadSaved?.();
      setIsProcessing(true);
      setProcessingLabel('Analyzing voices & background sound effects…');
      setSpeakers([]);
      setSegments([]);
      setChunks([]);
      setSelectedSegmentId(null);

      let duration =
        savedServerVideo?.durationSec ||
        preImported?.info?.durationSec ||
        (objectUrl ? await readVideoDuration(objectUrl) : 20);
      if (runId !== runIdRef.current) return;

      let activeMedia = preImported || null;
      if (
        !savedServerVideo &&
        !activeMedia &&
        shouldAutoUseUniversalEngine(submission.file.name, submission.file.type)
      ) {
        setConvertingInWatch(true);
        setProcessingLabel(`Converting ${submission.file.name} for built-in playback…`);
        try {
          const convResp = await fetch('/api/media/import', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-File-Name': encodeURIComponent(submission.file.name),
            },
            body: submission.file,
          });
          const convData = await convResp.json();
          if (convResp.ok && convData?.streamUrl) {
            activeMedia = convData as ImportedMediaResult;
            if (runId === runIdRef.current) {
              setUniversalSession(activeMedia);
              setVideoObjectUrl(activeMedia.streamUrl);
              if (activeMedia.info?.durationSec > 0) {
                duration = activeMedia.info.durationSec;
              }
            }
          }
        } catch {
          // Keep native fallback
        } finally {
          if (runId === runIdRef.current) setConvertingInWatch(false);
        }
      }
      if (runId !== runIdRef.current) return;

      setActiveProject({
        fileName: submission.file.name,
        fileSizeBytes: submission.file.size,
        mimeType: savedServerVideo?.mimeType || (activeMedia ? 'video/mp4' : submission.file.type || 'video/mp4'),
        durationSec: duration,
        isDemoSample: false,
        sourceLanguage: 'Detecting…',
      });

      let decoded: Awaited<ReturnType<typeof decodeVideoAudio>>;
      try {
        // Prefer the pre-separated server audio track for ultra-fast Auto-Dub (no video re-decode!).
        let fastSource: File = submission.file;
        if (savedServerVideo?.audioSeparated && savedServerVideo.audioUrl) {
          const fastResp = await fetch(savedServerVideo.audioUrl, { cache: 'no-store' });
          if (fastResp.ok) {
            const wavBlob = await fastResp.blob();
            if (wavBlob.size > 100) {
              fastSource = new File([wavBlob], 'separated_audio.wav', { type: 'audio/wav' });
            }
          }
        }
        decoded = await decodeVideoAudio(fastSource, duration);
        if (!decoded.audioBuffer && activeMedia?.audioUrl) {
          const wavResp = await fetch(activeMedia.audioUrl);
          if (wavResp.ok) {
            const wavBlob = await wavResp.blob();
            const wavFile = new File([wavBlob], 'extracted.wav', { type: 'audio/wav' });
            const extractedDecoded = await decodeVideoAudio(wavFile, duration);
            if (extractedDecoded.audioBuffer) {
              decoded = extractedDecoded;
            }
          }
        }
      } catch (decodeErr) {
        if (runId === runIdRef.current) {
          setErrorBanner(
            decodeErr instanceof Error
              ? decodeErr.message
              : 'Could not read audio track from this video file.'
          );
          setIsProcessing(false);
          setProcessingLabel('');
        }
        return;
      }
      if (runId !== runIdRef.current) return;

      originalBufferRef.current = decoded.audioBuffer;
      setWaveformPeaks(decoded.waveformPeaks);

      setActiveProject({
        fileName: submission.file.name,
        fileSizeBytes: submission.file.size,
        mimeType: submission.file.type || 'video/mp4',
        durationSec: decoded.durationSec,
        isDemoSample: false,
        sourceLanguage: 'Detecting…',
      });

      const initialChunks: ChunkProgress[] = decoded.chunks.map((c) => ({
        index: c.index,
        startSec: c.startSec,
        endSec: c.endSec,
        status: 'queued',
      }));
      setChunks(initialChunks);

      let knownSpeakers: Speaker[] = [];
      let detectedSourceLang = savedServerVideo?.sourceLanguage || 'Auto-detected';
      let detectedSfx: SfxPresetId = 'none';
      const finalizedMap = new Map<string, DubSegment>();
      let hasAutoStarted = false;

      for (const chunk of decoded.chunks) {
        if (runId !== runIdRef.current) return;
        setChunks((prev) =>
          prev.map((c) => (c.index === chunk.index ? { ...c, status: 'analyzing' } : c))
        );
        setProcessingLabel(
          `AI analyzing chunk ${chunk.index + 1}/${decoded.chunks.length} (${formatTimecode(
            chunk.startSec
          )}–${formatTimecode(chunk.endSec)})…`
        );

        try {
          let mediaBase64 = '';
          let mimeType = 'audio/wav';

          if (decoded.audioBuffer) {
            mediaBase64 = await sliceAudioBufferTo16kWavBase64(
              decoded.audioBuffer,
              chunk.startSec,
              chunk.endSec
            );
            mimeType = 'audio/wav';
          } else {
            if (submission.file.size > 32 * 1024 * 1024) {
              throw new Error(
                'Browser could not decode this container audio and file exceeds 32 MB for direct upload.'
              );
            }
            const buf = await submission.file.arrayBuffer();
            mediaBase64 = arrayBufferToBase64(buf);
            mimeType = submission.file.type || 'video/mp4';
          }

          const resp = await fetch('/api/dub/analyze-chunk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mediaBase64,
              mimeType,
              targetLanguage: submission.targetLanguage.name,
              chunkIndex: chunk.index,
              chunkStartSec: chunk.startSec,
              chunkDurationSec: chunk.durationSec,
              knownSpeakers: knownSpeakers.map((s) => ({
                id: s.id,
                label: s.label,
                profile: s.activeProfile,
              })),
            }),
          });

          const data = await resp.json();
          if (!resp.ok) throw new Error(data?.error || `Chunk ${chunk.index + 1} analysis failed.`);
          if (runId !== runIdRef.current) return;

          if (data.sourceLanguage) {
            detectedSourceLang = data.sourceLanguage;
            setActiveProject((prev) =>
              prev ? { ...prev, sourceLanguage: data.sourceLanguage } : prev
            );
          }

          knownSpeakers = assignDistinctCharacterVoices(
            Array.isArray(data.speakers) ? data.speakers : [],
            knownSpeakers
          );
          const mergedMap = new Map(knownSpeakers.map((s) => [s.id, s]));
          setSpeakers(knownSpeakers);

          const currentAnimalMode = mixRef.current.animalDubMode;
          const currentSyncFit = mixRef.current.syncRateFitting;
          const chunkSegs: DubSegment[] = (data.segments || []).map((s: DubSegment) => {
            const willSynth = shouldSynthesizeSegment(s, currentAnimalMode);
            const entrySeg: DubSegment = {
              ...s,
              status: willSynth ? 'synthesizing' : 'preserved',
            };
            finalizedMap.set(entrySeg.id, entrySeg);
            return entrySeg;
          });

          // Automatically apply AI-selected background SFX preset (no manual picking needed!)
          if (chunk.index === 0) {
            const aiSfx = normalizeRecommendedSfx(data.recommendedSfxPreset);
            if (aiSfx !== 'none') {
              detectedSfx = aiSfx as SfxPresetId;
              setSfxPreset(detectedSfx);
            } else {
              const sfxCue = chunkSegs.find((s) => s.kind === 'sfx_ambience');
              const matched = mapSoundLabelToSfxPreset(sfxCue?.soundLabel || sfxCue?.originalText);
              if (matched !== 'none') {
                detectedSfx = matched;
                setSfxPreset(matched);
              }
            }
          }

          setSegments((prev) => [...prev, ...chunkSegs].sort((a, b) => a.startSec - b.startSec));
          if (chunk.index === 0 && chunkSegs.length > 0) {
            setSelectedSegmentId(chunkSegs[0].id);
          }

          setChunks((prev) =>
            prev.map((c) => (c.index === chunk.index ? { ...c, status: 'synthesizing' } : c))
          );

          const toSynth = chunkSegs.filter((s) => shouldSynthesizeSegment(s, currentAnimalMode));
          let chunkSynthErrors = 0;
          let lastChunkSynthError = '';
          for (let i = 0; i < toSynth.length; i += 1) {
            if (runId !== runIdRef.current) return;
            const seg = toSynth[i];
            const spk = mergedMap.get(seg.speakerId) || knownSpeakers[0];
            if (!spk) continue;
            setProcessingLabel(
              `Chunk ${chunk.index + 1}/${decoded.chunks.length} · Voicing ${spk.label} (${
                i + 1
              }/${toSynth.length})`
            );
            try {
              const voiced = await synthesizeOneSegment(
                seg,
                spk,
                submission.targetLanguage,
                currentAnimalMode,
                currentSyncFit
              );
              if (runId !== runIdRef.current) return;
              finalizedMap.set(voiced.id, voiced);
              setSegments((prev) => prev.map((p) => (p.id === voiced.id ? voiced : p)));

              // Start live playback right away once first dubbed voice finishes!
              if (!hasAutoStarted) {
                hasAutoStarted = true;
                void startPlayback(0);
              }
            } catch (err) {
              chunkSynthErrors += 1;
              const msg = err instanceof Error ? err.message : 'Voice synthesis failed.';
              lastChunkSynthError = msg;
              const errored: DubSegment = { ...seg, status: 'error', errorMessage: msg };
              finalizedMap.set(errored.id, errored);
              setSegments((prev) =>
                prev.map((p) =>
                  p.id === seg.id ? errored : p
                )
              );
            }
          }
          if (chunkSynthErrors > 0 && runId === runIdRef.current) {
            setErrorBanner(
              `Voice synthesis failed on ${chunkSynthErrors}/${toSynth.length} lines: ${lastChunkSynthError}`
            );
          }

          setChunks((prev) =>
            prev.map((c) => (c.index === chunk.index ? { ...c, status: 'ready' } : c))
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Chunk processing failed.';
          setErrorBanner(msg);
          setChunks((prev) =>
            prev.map((c) =>
              c.index === chunk.index ? { ...c, status: 'error', error: msg } : c
            )
          );
          break;
        }
      }

      if (runId === runIdRef.current) {
        setIsProcessing(false);
        setProcessingLabel('');

        // Persist dubbed script & cached voices permanently on server so Watch & Reels restore instantly
        if (savedServerVideo && finalizedMap.size > 0) {
          const allFinalSegs = Array.from(finalizedMap.values()).sort(
            (a, b) => a.startSec - b.startSec
          );
          const langCode = submission.targetLanguage.code;
          const savedOk = await saveVideoDub(savedServerVideo.id, {
            targetLanguageCode: langCode,
            targetLanguageName: submission.targetLanguage.name,
            sourceLanguage: detectedSourceLang,
            recommendedSfxPreset: detectedSfx,
            speakers: knownSpeakers,
            segments: allFinalSegs,
          });
          if (savedOk) {
            void updateLibraryVideoMeta(savedServerVideo.id, {
              sourceLanguage: detectedSourceLang,
              sfxPreset: detectedSfx,
              targetLanguage: submission.targetLanguage.name,
            }).then((updatedRec) => {
              if (updatedRec) {
                setServerVideos((prev) =>
                  prev.map((v) => (v.id === updatedRec.id ? updatedRec : v))
                );
              }
            });
          }
        }
      }
    },
    [getAudioContext, startPlayback, stopAllAudioSources, synthesizeOneSegment, user]
  );

  // Trigger live AI dubbing directly on an already-saved Firebase video (via its Storage URL)
  const handleRunDubOnActiveFirebase = useCallback(async () => {
    const rec = activeFirebaseRef.current;
    if (!rec?.videoUrl) {
      attachFileInputRef.current?.click();
      return;
    }
    setErrorBanner(null);
    setIsProcessing(true);
    setProcessingLabel('Loading saved video for live AI dubbing…');
    try {
      const resp = await fetch(rec.videoUrl);
      if (!resp.ok) throw new Error('Could not fetch the saved video file. Select a local copy instead.');
      const blob = await resp.blob();
      const file = new File([blob], rec.fileName || 'video.mp4', {
        type: blob.type || 'video/mp4',
      });
      await handleUploadSubmit({
        file,
        title: rec.title,
        targetLanguage: selectedLanguage,
        detectedAspect: aspectMode,
      });
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : 'Could not load video URL directly. Select your local video file to run AI dubbing.'
      );
      setIsProcessing(false);
      setProcessingLabel('');
    }
  }, [aspectMode, handleUploadSubmit, selectedLanguage]);

  // One-tap or auto-triggered AI Auto-Dub for a saved server video
  const handleAutoDubActiveServerVideo = useCallback(
    async (targetVideo?: ServerVideoRecord, targetLangOverride?: TargetLanguage) => {
      const rec = targetVideo || activeServerRef.current;
      if (!rec) return;
      const targetLang = targetLangOverride || selectedLanguage;
      setErrorBanner(null);
      setIsProcessing(true);
      setProcessingLabel(`Starting AI Auto-Dub in ${targetLang.name}…`);
      try {
        const audioUrl = rec.audioUrl || `/api/library/${encodeURIComponent(rec.id)}/audio`;
        const wavResp = await fetch(audioUrl, { cache: 'no-store' });
        if (!wavResp.ok) {
          throw new Error('Could not load separated audio track for Auto-Dub.');
        }
        const wavBlob = await wavResp.blob();
        if (wavBlob.size <= 100) {
          throw new Error('This video does not contain a readable audio track.');
        }
        const audioFile = new File([wavBlob], `${rec.title}.wav`, { type: 'audio/wav' });
        await handleUploadSubmit(
          {
            file: audioFile,
            title: rec.title,
            targetLanguage: targetLang,
            detectedAspect: rec.aspectRatio,
          },
          null,
          undefined,
          rec
        );
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : 'Could not run Auto-Dub on this saved video.'
        );
        setIsProcessing(false);
        setProcessingLabel('');
      }
    },
    [handleUploadSubmit, selectedLanguage]
  );

  const openServerVideo = useCallback(
    async (vid: ServerVideoRecord, preferVertical: boolean) => {
      stopAllAudioSources();
      getAudioContext();
      const runId = ++runIdRef.current;
      setErrorBanner(null);
      setIsPlaying(false);
      setCurrentTimeSec(0);
      setSfxPreviewActive(false);
      originalBufferRef.current = null;
      dubBuffersRef.current.clear();
      if (videoObjectUrlRef.current && videoObjectUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(videoObjectUrlRef.current);
      }
      activeFirebaseRef.current = null;
      activeServerRef.current = vid;
      setActiveFirebaseId(null);
      setActiveServerId(vid.id);
      setActiveLocalFile(null);
      setUniversalSession(null);
      setConvertingInWatch(false);
      setActiveTitle(vid.title);
      setActivePosterUrl(vid.posterUrl || CATALOG_ITEMS[0].posterUrl);
      setActiveCategory(vid.category);
      setAspectMode(preferVertical ? '9:16' : vid.aspectRatio);
      setSfxPreset((normalizeRecommendedSfx(vid.sfxPreset) as SfxPresetId) || 'none');
      setVideoObjectUrl(null);
      setActiveProject({
        fileName: vid.fileName,
        fileSizeBytes: vid.sizeBytes,
        mimeType: 'application/x-onshort-frames',
        durationSec: Math.max(2, vid.durationSec || 20),
        isDemoSample: false,
        sourceLanguage: vid.sourceLanguage || 'Auto-detected',
      });
      setSpeakers([]);
      setSegments([]);
      setChunks([]);
      setSelectedSegmentId(null);
      setWaveformPeaks(
        Array.from({ length: 120 }, (_, i) =>
          Number((0.2 + 0.5 * Math.abs(Math.sin(i * 0.25))).toFixed(2))
        )
      );
      setRoute('watch');
      if (runId !== runIdRef.current) return;

      // Load original audio waveform buffer for clean Original / Dub / Both ducking
      if (vid.audioSeparated) {
        void fetch(vid.audioUrl || `/api/library/${encodeURIComponent(vid.id)}/audio`, {
          cache: 'no-store',
        })
          .then(async (resp) => {
            if (!resp.ok || runId !== runIdRef.current) return;
            const blob = await resp.blob();
            if (blob.size <= 100 || runId !== runIdRef.current) return;
            const decoded = await decodeVideoAudio(
              new File([blob], `${vid.title}.wav`, { type: 'audio/wav' }),
              vid.durationSec
            );
            if (runId !== runIdRef.current) return;
            if (decoded.audioBuffer) originalBufferRef.current = decoded.audioBuffer;
            if (decoded.waveformPeaks.length > 0) setWaveformPeaks(decoded.waveformPeaks);
          })
          .catch(() => undefined);
      }

      // Restore saved dubbing instantaneously OR auto-trigger AI Auto-Dub right away
      const savedDub = await fetchSavedDub(vid.id, selectedLanguage.code);
      if (runId !== runIdRef.current) return;
      if (savedDub && (await hydrateDubBundle(runId, savedDub, vid.durationSec || 20))) {
        return;
      }
      if (vid.audioSeparated) {
        void handleAutoDubActiveServerVideo(vid, selectedLanguage);
      }
    },
    [
      getAudioContext,
      handleAutoDubActiveServerVideo,
      hydrateDubBundle,
      selectedLanguage,
      stopAllAudioSources,
    ]
  );

  const handleWatchCard = useCallback(
    (card: UnifiedVideoCard, preferVertical: boolean) => {
      if (card.serverRef) {
        void openServerVideo(card.serverRef, preferVertical);
        return;
      }
      if (card.catalogRef) {
        void openCatalogItem(card.catalogRef, preferVertical);
        return;
      }
      if (card.firebaseRef) {
        stopAllAudioSources();
        runIdRef.current += 1;
        setErrorBanner(null);
        setIsProcessing(false);
        setProcessingLabel('');
        setIsPlaying(false);
        setCurrentTimeSec(0);
        setSfxPreviewActive(false);
        originalBufferRef.current = null;
        dubBuffersRef.current.clear();
        if (videoObjectUrlRef.current && videoObjectUrlRef.current.startsWith('blob:')) {
          URL.revokeObjectURL(videoObjectUrlRef.current);
        }
        activeFirebaseRef.current = card.firebaseRef;
        activeServerRef.current = null;
        setActiveServerId(null);
        setActiveLocalFile(null);
        setUniversalSession(null);
        setConvertingInWatch(false);
        setActiveTitle(card.title);
        setActivePosterUrl(card.posterUrl);
        setActiveCategory(card.category);
        setActiveFirebaseId(card.id);
        setAspectMode(preferVertical ? '9:16' : card.aspectRatio);
        setSfxPreset((card.sfxPreset as SfxPresetId) || 'none');
        setVideoObjectUrl(card.firebaseRef.videoUrl || null);
        setActiveProject({
          fileName: card.firebaseRef.fileName,
          fileSizeBytes: card.firebaseRef.fileSizeBytes || 0,
          mimeType: 'video/mp4',
          durationSec: Math.max(5, card.firebaseRef.durationSec || 20),
          isDemoSample: !card.firebaseRef.videoUrl,
          sourceLanguage: card.sourceLanguage,
        });
        setSpeakers([]);
        setSegments([]);
        setChunks([]);
        setSelectedSegmentId(null);
        setWaveformPeaks(
          Array.from({ length: 120 }, (_, i) =>
            Number((0.2 + 0.5 * Math.abs(Math.sin(i * 0.25))).toFixed(2))
          )
        );
        setRoute('watch');
      }
    },
    [openCatalogItem, openServerVideo, stopAllAudioSources]
  );

  // Fallback codec conversion directly inside the Watch player if native <video> fails
  const handleFixCodecInWatch = useCallback(async () => {
    if (!activeLocalFile || convertingInWatch) return;
    setConvertingInWatch(true);
    setErrorBanner(null);
    setProcessingLabel('Converting video codec for built-in playback…');
    try {
      const resp = await fetch('/api/media/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(activeLocalFile.name),
        },
        body: activeLocalFile,
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.error || 'Could not convert video for built-in playback.');
      setUniversalSession(data as ImportedMediaResult);
      setVideoObjectUrl(data.streamUrl);
      setSaveNotice('Switched to built-in universal codec playback.');
      window.setTimeout(() => setSaveNotice(null), 3500);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Built-in player could not convert this video.'
      );
    } finally {
      setConvertingInWatch(false);
      setProcessingLabel('');
    }
  }, [activeLocalFile, convertingInWatch]);

  // Support ?sample=1, ?view=reels, or ?view=player URL params
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('view') === 'reels') {
      setRoute('reels');
    } else if (params.get('view') === 'player') {
      setRoute('player');
    } else if (params.get('sample') === '1') {
      void openCatalogItem(CATALOG_ITEMS[0], true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);



  const handleResynthesizeSpeaker = useCallback(
    async (speakerId: string) => {
      const spk = speakersRef.current.find((s) => s.id === speakerId);
      if (!spk) return;
      const targets = segmentsRef.current.filter(
        (s) =>
          s.speakerId === speakerId &&
          s.kind !== 'sfx_ambience' &&
          s.translatedText.trim().length > 0 &&
          shouldSynthesizeSegment(s, mixRef.current.animalDubMode)
      );
      if (targets.length === 0) return;

      setBusySpeakerIds((prev) => new Set(prev).add(speakerId));
      setSegments((prev) =>
        prev.map((s) =>
          targets.some((t) => t.id === s.id)
            ? { ...s, status: 'synthesizing', errorMessage: undefined }
            : s
        )
      );

      for (const seg of targets) {
        try {
          const voiced = await synthesizeOneSegment(
            seg,
            spk,
            selectedLanguage,
            mixRef.current.animalDubMode,
            mixRef.current.syncRateFitting
          );
          setSegments((prev) => prev.map((p) => (p.id === voiced.id ? voiced : p)));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Re-synthesis failed.';
          setSegments((prev) =>
            prev.map((p) => (p.id === seg.id ? { ...p, status: 'error', errorMessage: msg } : p))
          );
        }
      }

      setBusySpeakerIds((prev) => {
        const next = new Set(prev);
        next.delete(speakerId);
        return next;
      });
    },
    [selectedLanguage, synthesizeOneSegment]
  );

  const handleResynthesizeSegment = useCallback(
    async (segmentId: string) => {
      const seg = segmentsRef.current.find((s) => s.id === segmentId);
      if (!seg) return;
      const spk = speakersRef.current.find((s) => s.id === seg.speakerId);
      if (!spk) return;

      setSegments((prev) =>
        prev.map((p) =>
          p.id === segmentId ? { ...p, status: 'synthesizing', errorMessage: undefined } : p
        )
      );

      try {
        const voiced = await synthesizeOneSegment(
          seg,
          spk,
          selectedLanguage,
          mixRef.current.animalDubMode,
          mixRef.current.syncRateFitting
        );
        setSegments((prev) => prev.map((p) => (p.id === voiced.id ? voiced : p)));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Synthesis failed.';
        setErrorBanner(msg);
        setSegments((prev) =>
          prev.map((p) =>
            p.id === segmentId ? { ...p, status: 'error', errorMessage: msg } : p
          )
        );
      }
    },
    [selectedLanguage, synthesizeOneSegment]
  );

  const handleLanguageChangeInWatch = useCallback(
    async (lang: TargetLanguage) => {
      setSelectedLanguage(lang);
      if (!activeProject) return;
      stopAllAudioSources();
      setIsPlaying(false);
      dubBuffersRef.current.clear();
      const runId = ++runIdRef.current;

      const srv = activeServerRef.current;
      if (srv) {
        const cached = await fetchSavedDub(srv.id, lang.code);
        if (runId !== runIdRef.current) return;
        if (cached && (await hydrateDubBundle(runId, cached, activeProject.durationSec))) {
          return;
        }
        if (segmentsRef.current.length === 0) {
          await handleAutoDubActiveServerVideo(srv, lang);
          return;
        }
      }

      const matchedCat = CATALOG_ITEMS.find((c) => `${c.id}.mp4` === activeProject.fileName);
      if (matchedCat) {
        const catCached = await fetchCatalogDubCache(matchedCat.id, lang.code);
        if (runId !== runIdRef.current) return;
        if (catCached && (await hydrateDubBundle(runId, catCached, activeProject.durationSec))) {
          return;
        }
      }

      if (segmentsRef.current.length === 0) return;

      const finalSegs = await translateAndSynthesizeAll(
        runId,
        activeProject.durationSec,
        lang,
        segmentsRef.current,
        speakersRef.current,
        mixRef.current.animalDubMode,
        mixRef.current.syncRateFitting,
        { autoStartOnFirstReady: true }
      );
      if (runId !== runIdRef.current) return;

      if (srv && finalSegs.some((s) => s.status === 'ready')) {
        void saveVideoDub(srv.id, {
          targetLanguageCode: lang.code,
          targetLanguageName: lang.name,
          sourceLanguage: activeProject.sourceLanguage,
          recommendedSfxPreset: sfxPreset,
          speakers: speakersRef.current,
          segments: finalSegs,
        });
      } else if (matchedCat && finalSegs.some((s) => s.status === 'ready')) {
        void saveCatalogDubCache(matchedCat.id, lang.code, {
          targetLanguageCode: lang.code,
          targetLanguageName: lang.name,
          sourceLanguage: matchedCat.sourceLanguage,
          recommendedSfxPreset: matchedCat.sfxPreset,
          speakers: speakersRef.current,
          segments: finalSegs,
        });
      }
    },
    [
      activeProject,
      handleAutoDubActiveServerVideo,
      hydrateDubBundle,
      sfxPreset,
      stopAllAudioSources,
      translateAndSynthesizeAll,
    ]
  );

  const handleTriggerOneShotSfx = useCallback((id: OneShotSfxId) => {
    sfxEngineRef.current?.triggerOneShot(id, Math.max(0.35, sfxVolume));
  }, [sfxVolume]);

  const readyCueCount = useMemo(
    () => segments.filter((s) => s.status === 'ready').length,
    [segments]
  );

  const bookmarkedCards = useMemo<UnifiedVideoCard[]>(() => {
    return reelCards.filter((c) => bookmarks.has(c.id));
  }, [bookmarks, reelCards]);

  const activeServerRecord = useMemo(
    () => serverVideos.find((v) => v.id === activeServerId) || activeServerRef.current,
    [activeServerId, serverVideos]
  );

  const handleToggleServerVisibility = useCallback((vid: ServerVideoRecord) => {
    const nextVis = vid.visibility === 'private' ? 'public' : 'private';
    void updateLibraryVideoMeta(vid.id, { visibility: nextVis }).then((updated) => {
      if (!updated) return;
      if (activeServerRef.current?.id === updated.id) {
        activeServerRef.current = updated;
      }
      setServerVideos((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
      setSaveNotice(
        nextVis === 'public' ? 'Video published to Onshort feed.' : 'Video set to Private.'
      );
      window.setTimeout(() => setSaveNotice(null), 2600);
    });
  }, []);

  const showMiniPlayer = Boolean(activeProject && route !== 'watch' && route !== 'reels');

  return (
    <div
      className={`flex min-h-screen overflow-x-clip flex-col bg-black text-white ${
        route === 'reels' ? 'pb-0' : showMiniPlayer ? 'pb-32' : 'pb-20'
      }`}
    >
      {/* Native App Header: hidden on full-screen Shorts/Reels for true 100% viewport immersion */}
      {route !== 'reels' && (
      <header className="sticky top-0 z-30 border-b border-white/12 bg-black/95 px-4 backdrop-blur-md sm:px-6">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-3">
          {searchOpen ? (
            <div className="flex flex-1 items-center gap-2">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/45"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (route !== 'home') {
                      setRoute('home');
                    }
                  }}
                  placeholder="Search movies, K-dramas, shorts…"
                  aria-label="Search movies, Korean dramas, and shorts"
                  className="h-9 w-full rounded-full border border-white/25 bg-[#101010] pl-9 pr-8 text-sm text-white placeholder-white/45 focus:border-white focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/55 hover:text-white"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchOpen(false);
                }}
                className="shrink-0 px-1.5 text-xs font-medium text-white/75 hover:text-white"
              >
                Cancel
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setHomeFilter('all');
                  setRoute('home');
                }}
                className="whitespace-nowrap font-display text-xl font-extrabold tracking-tight text-white"
              >
                Onshort
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label="Search catalog"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-[#0D0D0D] text-white hover:bg-white hover:text-black"
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                </button>

                {user ? (
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    aria-label={`Sign out (${user.displayName || 'Account'})`}
                    className="flex h-9 items-center gap-1.5 rounded-full border border-white/15 bg-[#0D0D0D] px-3 text-xs font-medium text-white hover:border-white"
                  >
                    <span className="hidden max-w-[90px] truncate sm:inline">
                      {user.displayName || 'Account'}
                    </span>
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleSignIn()}
                    aria-label="Sign in"
                    className="flex h-9 items-center gap-1.5 rounded-full border border-white/20 bg-[#0D0D0D] px-3 text-xs font-medium text-white hover:bg-white hover:text-black"
                  >
                    <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Sign in</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </header>
      )}

      {/* Toast Notice */}
      {saveNotice && (
        <div
          role="status"
          className="flex items-center justify-between border-b border-white/15 bg-[#0D0D0D] px-4 py-2 text-xs text-white sm:px-6"
        >
          <span className="flex items-center gap-2">
            <CloudCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {saveNotice}
          </span>
          <button
            type="button"
            onClick={() => setSaveNotice(null)}
            className="text-white/60 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Floating Upload Progress Indicator (stays visible even if user switches screens) */}
      {serverUploadProgress && !showUploadModal && (
        <div
          role="status"
          className="fixed inset-x-4 top-16 z-40 mx-auto max-w-md rounded-2xl border border-white/25 bg-[#0F0F0F]/95 p-3 shadow-2xl backdrop-blur-md"
        >
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 font-semibold text-white">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              {serverUploadProgress.stage === 'uploading'
                ? 'Uploading to vault…'
                : serverUploadProgress.stage === 'separating_audio'
                ? 'Separating audio track…'
                : serverUploadProgress.stage === 'extracting_frames'
                ? 'Saving frame-by-frame…'
                : 'Shielding video…'}
            </span>
            <span className="font-mono font-semibold text-white tabular-nums">
              {serverUploadProgress.percent}%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full bg-white transition-all"
              style={{ width: `${serverUploadProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Route Views */}
      {route === 'home' && (
        <CatalogHomeView
          activeFilter={homeFilter}
          onFilterChange={setHomeFilter}
          searchQuery={searchQuery}
          catalogItems={CATALOG_ITEMS}
          serverVideos={serverVideos}
          publicUploads={publicUploads}
          myUploads={myUploads}
          bookmarks={bookmarks}
          onWatchItem={handleWatchCard}
          onToggleBookmark={(item) => void handleToggleBookmark(item)}
          onOpenUpload={() => setShowUploadModal(true)}
          onOpenReels={(startId) => {
            setReelsStartId(startId);
            setRoute('reels');
          }}
        />
      )}

      {route === 'library' && (
        <LibraryView
          serverVideos={serverVideos}
          bookmarkedCards={bookmarkedCards}
          fallbackPoster={CATALOG_ITEMS[2]?.posterUrl || CATALOG_ITEMS[0]?.posterUrl}
          onWatchServerVideo={(vid, pref) => void openServerVideo(vid, pref)}
          onToggleServerVisibility={handleToggleServerVisibility}
          onDeleteServerVideo={(id) => {
            void deleteLibraryVideoById(id).then((ok) => {
              if (ok) {
                setServerVideos((prev) => prev.filter((v) => v.id !== id));
                setSaveNotice('Removed video from server library.');
                window.setTimeout(() => setSaveNotice(null), 2500);
              }
            });
          }}
          onWatchCard={handleWatchCard}
          onOpenReels={(startId) => {
            setReelsStartId(startId);
            setRoute('reels');
          }}
          onOpenUpload={() => setShowUploadModal(true)}
          onToggleBookmark={(card) => void handleToggleBookmark(card)}
        />
      )}

      {route === 'reels' && (
        <ReelsFeedView
          items={reelCards}
          initialId={reelsStartId}
          selectedLanguage={selectedLanguage}
          onLanguageChange={(lang) => setSelectedLanguage(lang)}
          bookmarks={bookmarks}
          likedIds={likedIds}
          sfxPreset={sfxPreset}
          onSfxPresetChange={setSfxPreset}
          onToggleLike={(item) => void handleToggleLike(item)}
          onToggleBookmark={(item) => void handleToggleBookmark(item)}
          onOpenFullDub={(item) => handleWatchCard(item, true)}
          onExitReels={() => setRoute('home')}
        />
      )}

      {/* Keep SystemVideoPlayer mounted so switching tabs NEVER loses your loaded video */}
      <div className={route === 'player' ? 'block pb-20' : 'hidden'}>
        <SystemVideoPlayer
          onSendToAiDub={(file, imported) => {
            void handleUploadSubmit(
              {
                file,
                title: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
                targetLanguage: selectedLanguage,
                detectedAspect:
                  imported && imported.info.height > imported.info.width ? '9:16' : '16:9',
              },
              imported || null
            );
          }}
        />
      </div>

      {route === 'watch' && activeProject && (
        <main className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col bg-black px-3 py-3 sm:px-6 sm:py-4">
          {/* Compact Single-Row Watch Header */}
          <div className="mb-3 flex items-center justify-between gap-2 border-b border-white/12 pb-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setRoute('home')}
                aria-label="Minimize video and go back"
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-white/20 px-2.5 text-xs font-medium text-white hover:bg-white hover:text-black"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Back</span>
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-semibold text-white sm:text-base">
                  {activeTitle}
                </h1>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {activeServerRecord && (
                <button
                  type="button"
                  onClick={() => handleToggleServerVisibility(activeServerRecord)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                    activeServerRecord.visibility !== 'private'
                      ? 'border-white/25 bg-white/10 text-white hover:bg-white hover:text-black'
                      : 'border-white/20 bg-black text-white/75 hover:border-white hover:text-white'
                  }`}
                >
                  {activeServerRecord.visibility !== 'private' ? (
                    <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {activeServerRecord.visibility !== 'private' ? 'Published' : 'Publish'}
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowExportModal(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-semibold text-black hover:bg-white/85"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Export</span>
              </button>

              {activeLocalFile && !universalSession && (
                <button
                  type="button"
                  disabled={convertingInWatch}
                  onClick={() => void handleFixCodecInWatch()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/25 bg-black px-2.5 text-xs font-medium text-white hover:bg-white hover:text-black disabled:opacity-40"
                >
                  <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Fix
                </button>
              )}
            </div>
          </div>

          {/* Live AI Status / Error (below player chrome, never overlapping the video!) */}
          {isProcessing && (
            <div
              role="status"
              className="mb-2.5 flex items-center justify-between rounded-xl border border-white/15 bg-[#0B0B0B] px-3.5 py-2 text-xs text-white"
            >
              <span className="flex min-w-0 items-center gap-2 truncate">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                <span className="truncate">{processingLabel || 'Live AI dubbing in progress…'}</span>
              </span>
              <span className="ml-2 shrink-0 font-mono tabular-nums text-white/65">
                {readyCueCount} ready
              </span>
            </div>
          )}

          {errorBanner && (
            <div
              role="alert"
              className="mb-2.5 flex items-center justify-between rounded-xl border border-red-500/40 bg-red-950/40 px-3.5 py-2 text-xs text-red-200"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                {errorBanner}
              </span>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="ml-2 shrink-0 rounded border border-red-400/40 px-2 py-0.5 text-[11px] hover:bg-red-900/40"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeFirebaseId && segments.length === 0 && !isProcessing && (
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/15 bg-[#0A0A0A] px-3.5 py-2.5 text-xs text-white/85">
              <span>
                {activeFirebaseRef.current?.videoUrl
                  ? 'Ready to analyze speakers and generate live AI dubbing.'
                  : 'Choose a local video file to run live AI dubbing and subtitles.'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleRunDubOnActiveFirebase()}
                  className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-black hover:bg-white/85"
                >
                  {activeFirebaseRef.current?.videoUrl ? 'Start Live AI Dub' : 'Choose Local Video'}
                </button>
                <input
                  ref={attachFileInputRef}
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv"
                  className="sr-only"
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    if (picked && activeFirebaseRef.current) {
                      const rec = activeFirebaseRef.current;
                      void handleUploadSubmit({
                        file: picked,
                        title: rec.title,
                        targetLanguage: selectedLanguage,
                        detectedAspect: aspectMode,
                      });
                    }
                    e.target.value = '';
                  }}
                />
              </div>
            </div>
          )}

          {/* Clean Video Stage: ONLY Caption + Auto-Hiding Play/Length/Time/Settings Controls */}
          <div className="flex flex-col items-center justify-center">
            <div
              ref={watchStageRef}
              onMouseMove={wakePlayerHud}
              onPointerDown={wakePlayerHud}
              onMouseLeave={() => {
                if (isPlaying && !settingsMenuOpen) {
                  setPlayerHudVisible(false);
                }
              }}
              className={`relative flex items-center justify-center bg-black ${
                isFullscreen
                  ? 'h-screen w-screen'
                  : aspectMode === '9:16'
                  ? 'aspect-[9/16] max-h-[54dvh] sm:max-h-[58dvh] w-auto max-w-full rounded-2xl border border-white/15'
                  : 'aspect-video max-h-[54dvh] w-full max-w-[920px] rounded-2xl border border-white/15'
              }`}
            >
              <div
                className={`relative h-full w-full overflow-hidden bg-black ${
                  isFullscreen ? '' : 'rounded-2xl'
                }`}
              >
              {activeServerId && !activeProject.isDemoSample ? (
                <ProtectedVideoCanvas
                  videoId={activeServerId}
                  posterUrl={activePosterUrl}
                  fit="contain"
                  isPlaying={isPlaying}
                  muted={playerMuted || Boolean(originalBufferRef.current)}
                  volume={(viewMode === 'original' ? mix.originalVolume : 0.25) * playerVolume}
                  playbackRate={playbackSpeed}
                  qualityScale={
                    VIDEO_QUALITY_OPTIONS.find((q) => q.id === videoQuality)?.scale ?? 1
                  }
                  currentTimeSec={currentTimeSec}
                  onTogglePlay={() => {
                    wakePlayerHud();
                    handleTogglePlay();
                  }}
                />
              ) : activeProject.isDemoSample || !videoObjectUrl ? (
                <img
                  src={activePosterUrl}
                  alt={activeTitle}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onClick={() => {
                    wakePlayerHud();
                    handleTogglePlay();
                  }}
                  className={`h-full w-full cursor-pointer object-cover transition-transform duration-700 ${
                    isPlaying ? 'scale-[1.04]' : 'scale-100'
                  }`}
                />
              ) : (
                <video
                  ref={videoRef}
                  src={videoObjectUrl}
                  playsInline
                  disablePictureInPicture
                  controlsList="nodownload noplaybackrate"
                  onContextMenu={(e) => e.preventDefault()}
                  className="h-full w-full cursor-pointer object-contain"
                  onClick={() => {
                    wakePlayerHud();
                    handleTogglePlay();
                  }}
                  onError={() => {
                    if (activeLocalFile && !universalSession && !convertingInWatch) {
                      void handleFixCodecInWatch();
                    }
                  }}
                />
              )}
              </div>

              {convertingInWatch && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/85 text-center">
                  <Loader2 className="h-6 w-6 animate-spin text-white" aria-hidden="true" />
                  <p className="text-xs font-medium text-white">
                    Converting video for built-in playback…
                  </p>
                </div>
              )}

              {/* Subtle center Play button ONLY when paused (completely hidden while running!) */}
              {!isPlaying && !convertingInWatch && (
                <button
                  type="button"
                  onClick={() => {
                    wakePlayerHud();
                    handleTogglePlay();
                  }}
                  aria-label="Play video"
                  className="absolute z-20 flex h-14 w-14 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-md transition-transform hover:scale-105 hover:bg-black/80"
                >
                  <Play className="h-6 w-6 translate-x-0.5 fill-current" aria-hidden="true" />
                </button>
              )}

              {/* Clean Captions ONLY (NO extra speaker/status text over the video!) */}
              {activeCaptionSegments.length > 0 && (
                <div
                  aria-live="polite"
                  className={`pointer-events-none absolute inset-x-0 z-20 flex flex-col items-center gap-1 px-4 text-center transition-all duration-300 ${
                    playerHudVisible || settingsMenuOpen ? 'bottom-16' : 'bottom-3'
                  }`}
                >
                  {activeCaptionSegments.map((seg) => (
                    <div
                      key={seg.id}
                      className="max-w-[92%] rounded-lg bg-black/75 px-3 py-1 backdrop-blur-xs"
                    >
                      {viewMode === 'side_by_side' ? (
                        <div className="space-y-0.5">
                          <p className="text-xs font-semibold leading-snug text-white sm:text-sm">
                            {seg.translatedText || seg.originalText}
                          </p>
                          <p className="text-[11px] text-white/75">{seg.originalText}</p>
                        </div>
                      ) : (
                        <p className="text-xs font-semibold leading-snug text-white sm:text-sm">
                          {viewMode === 'original'
                            ? seg.originalText
                            : seg.translatedText || seg.originalText}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* In-Video Auto-Hiding Controls Overlay (Play/Pause, Length, Time, Volume, Settings, Fullscreen) */}
              <WatchControlsBar
                visible={playerHudVisible}
                isPlaying={isPlaying}
                currentTimeSec={currentTimeSec}
                durationSec={activeProject.durationSec}
                volume={playerVolume}
                muted={playerMuted}
                playbackSpeed={playbackSpeed}
                videoQuality={videoQuality}
                viewMode={viewMode}
                aspectMode={aspectMode}
                selectedLanguage={selectedLanguage}
                isFullscreen={isFullscreen}
                onTogglePlay={handleTogglePlay}
                onSeek={handleSeek}
                onVolumeChange={(v) => {
                  setPlayerVolume(v);
                  if (v > 0 && playerMuted) setPlayerMuted(false);
                }}
                onToggleMute={() => {
                  setPlayerMuted((m) => !m);
                }}
                onPlaybackSpeedChange={(spd) => {
                  setPlaybackSpeed(spd);
                }}
                onVideoQualityChange={setVideoQuality}
                onViewModeChange={setViewMode}
                onAspectModeChange={setAspectMode}
                onLanguageChange={(lang) => void handleLanguageChangeInWatch(lang)}
                onSettingsOpenChange={setSettingsMenuOpen}
                onUserActivity={wakePlayerHud}
                onToggleFullscreen={() => {
                  if (document.fullscreenElement) {
                    void document.exitFullscreen().catch(() => undefined);
                  } else {
                    void watchStageRef.current?.requestFullscreen?.().catch(() => undefined);
                  }
                }}
              />
            </div>
          </div>

          {/* Lower App Tabs: Live Transcript · Voices · Real-Time SFX · Audio Mix & Timeline */}
          <div className="mt-5">
            <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-white/15 pb-3">
              {(
                [
                  { id: 'script', label: 'Live AI Script & Dub' },
                  { id: 'voices', label: `Speakers & Voices (${speakers.length})` },
                  { id: 'sfx', label: 'Sound Effects (SFX)' },
                  { id: 'mix', label: 'Audio Mix & Timeline' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setWatchTab(tab.id)}
                  className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border px-4 text-xs font-semibold transition-colors ${
                    watchTab === tab.id
                      ? 'border-white bg-white text-black'
                      : 'border-white/20 bg-black text-white hover:border-white/55'
                  }`}
                >
                  {tab.id === 'sfx' && <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
                  {tab.label}
                </button>
              ))}
            </div>

            {watchTab === 'script' && (
              <div className="overflow-hidden rounded-xl border border-white/15">
                <ScriptInspector
                  segments={segments}
                  speakersById={speakersById}
                  viewMode={viewMode}
                  animalDubMode={mix.animalDubMode}
                  activeSegmentIds={activeSegmentIds}
                  selectedSegmentId={selectedSegmentId}
                  onSelectSegment={(seg) => setSelectedSegmentId(seg.id)}
                  onSeek={handleSeek}
                  onUpdateTranslatedText={(id, text) =>
                    setSegments((prev) =>
                      prev.map((s) => (s.id === id ? { ...s, translatedText: text } : s))
                    )
                  }
                  onResynthesizeSegment={(id) => void handleResynthesizeSegment(id)}
                  onPreviewSegment={handlePreviewSegment}
                />
              </div>
            )}

            {watchTab === 'voices' && (
              <div className="overflow-hidden rounded-xl border border-white/15">
                <SpeakerCastBar
                  speakers={speakers}
                  onResynthesizeSpeaker={(id) => void handleResynthesizeSpeaker(id)}
                  busySpeakerIds={busySpeakerIds}
                />
              </div>
            )}

            {watchTab === 'sfx' && (
              <SfxPanel
                preset={sfxPreset}
                volume={sfxVolume}
                onPresetChange={(p) => {
                  setSfxPreset(p);
                  setSfxPreviewActive(p !== 'none');
                }}
                onVolumeChange={(v) => setSfxVolume(v)}
                onTriggerOneShot={handleTriggerOneShotSfx}
              />
            )}

            {watchTab === 'mix' && (
              <div className="space-y-4 overflow-hidden rounded-xl border border-white/15">
                <MixControlsDrawer mix={mix} onChange={setMix} />
                <TimelinePanel
                  durationSec={activeProject.durationSec}
                  currentTimeSec={currentTimeSec}
                  waveformPeaks={waveformPeaks}
                  speakers={speakers}
                  segments={segments}
                  chunks={chunks}
                  mix={mix}
                  selectedSegmentId={selectedSegmentId}
                  onSeek={handleSeek}
                  onSelectSegment={(seg) => setSelectedSegmentId(seg.id)}
                />
              </div>
            )}
          </div>
        </main>
      )}

      {/* Upload Modal */}
      <UploadModal
        open={showUploadModal}
        onClose={() => setShowUploadModal(false)}
        defaultLanguage={selectedLanguage}
        onSubmit={(submission, onUploadSaved) =>
          handleUploadSubmit(submission, null, onUploadSaved)
        }
        serverProgress={serverUploadProgress}
      />

      {/* Export Dialog */}
      {activeProject && (
        <ExportModal
          open={showExportModal}
          onClose={() => setShowExportModal(false)}
          baseFileName={activeProject.fileName}
          targetLangCode={selectedLanguage.code}
          durationSec={activeProject.durationSec}
          originalBuffer={originalBufferRef.current}
          dubBuffersById={dubBuffersRef.current}
          segments={segments}
          speakersById={speakersById}
          mix={mix}
        />
      )}

      {/* Persistent Mini-Player Bar (never lose your active video when switching tabs) */}
      {showMiniPlayer && activeProject && (
        <MiniPlayerBar
          title={activeTitle || activeProject.fileName}
          subtitle={processingLabel || 'Auto-Dubbing…'}
          posterUrl={activePosterUrl}
          videoUrl={videoObjectUrl}
          currentTimeSec={currentTimeSec}
          durationSec={activeProject.durationSec}
          isPlaying={isPlaying}
          isProcessing={isProcessing}
          onExpand={() => setRoute('watch')}
          onTogglePlay={handleTogglePlay}
          onDismiss={() => {
            stopAllAudioSources();
            setIsPlaying(false);
            activeServerRef.current = null;
            activeFirebaseRef.current = null;
            setActiveServerId(null);
            setActiveFirebaseId(null);
            setActiveProject(null);
            setVideoObjectUrl(null);
            setActiveLocalFile(null);
            setUniversalSession(null);
          }}
        />
      )}

      {/* Bottom Task Bar */}
      <BottomTaskBar
        activeRoute={route}
        savedCount={serverVideos.length}
        onNavigate={(nextRoute) => setRoute(nextRoute)}
        onOpenUpload={() => setShowUploadModal(true)}
      />
    </div>
  );
}
