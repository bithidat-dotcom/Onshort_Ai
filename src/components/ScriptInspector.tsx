import { useEffect, useRef, useState } from 'react';
import {
  Play,
  RefreshCw,
  AlertCircle,
  Volume2,
  Mic,
  Square,
  Upload,
  Wand2,
  RotateCcw,
} from 'lucide-react';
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
  onAutoFixDub: () => void;
  onRecordPartVoice: (segmentId: string, audioBlob: Blob) => Promise<void>;
  onRevertPartToAi: (segmentId: string) => void;
  hideSpeakers?: boolean;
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
  onAutoFixDub,
  onRecordPartVoice,
  onRevertPartToAi,
  hideSpeakers = false,
}: ScriptInspectorProps) {
  const ordered = [...segments].sort((a, b) => a.startSec - b.startSec);

  const [recordingSegId, setRecordingSegId] = useState<string | null>(null);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [savingSegId, setSavingSegId] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<{ segId: string; message: string } | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetSegIdRef = useRef<string | null>(null);

  const cleanupRecording = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) {
        t.stop();
      }
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
    chunksRef.current = [];
  };

  useEffect(() => {
    return () => {
      cleanupRecording();
    };
  }, []);

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecording();
      setRecordingSegId(null);
      setRecordSeconds(0);
    }
  };

  const handleToggleRecord = async (segId: string) => {
    setVoiceError(null);
    if (recordingSegId === segId) {
      stopRecording();
      return;
    }
    if (recordingSegId) {
      stopRecording();
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setVoiceError({
        segId,
        message: 'Microphone recording unavailable here. Use Clip to upload a voice recording.',
      });
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const recordedBlob = new Blob(chunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        cleanupRecording();
        setRecordingSegId(null);
        setRecordSeconds(0);
        if (recordedBlob.size < 120) {
          setVoiceError({ segId, message: 'Recording was too short. Hold and speak cleanly.' });
          return;
        }
        setSavingSegId(segId);
        try {
          await onRecordPartVoice(segId, recordedBlob);
        } catch (err) {
          setVoiceError({
            segId,
            message: err instanceof Error ? err.message : 'Could not apply recorded voice.',
          });
        } finally {
          setSavingSegId(null);
        }
      };

      recorder.start(150);
      setRecordingSegId(segId);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      cleanupRecording();
      setRecordingSegId(null);
      setVoiceError({
        segId,
        message: 'Mic permission denied or missing. Use Clip to upload audio for this part.',
      });
    }
  };

  const handleOpenClipUpload = (segId: string) => {
    setVoiceError(null);
    uploadTargetSegIdRef.current = segId;
    fileInputRef.current?.click();
  };

  return (
    <aside
      aria-label="Timestamped script and subtitles"
      className="flex h-full min-h-[320px] flex-col bg-black"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.ogg,.webm"
        className="sr-only"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          const targetId = uploadTargetSegIdRef.current;
          e.target.value = '';
          if (!file || !targetId) return;
          setSavingSegId(targetId);
          setVoiceError(null);
          try {
            await onRecordPartVoice(targetId, file);
          } catch (err) {
            setVoiceError({
              segId: targetId,
              message: err instanceof Error ? err.message : 'Could not decode voice clip.',
            });
          } finally {
            setSavingSegId(null);
          }
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 px-4 py-3">
        <div>
          <h2 className="text-xs font-semibold text-white">
            {viewMode === 'side_by_side'
              ? 'Part-by-Part Script & Voice Dub'
              : viewMode === 'original'
              ? 'Original Transcript'
              : 'Translated AI Dub Script'}
          </h2>
          <p className="mt-0.5 text-[11px] text-white/55">
            Tap Record or Clip on any part to dub with your own voice · Tap Auto-Fix Dub to perfect sync
          </p>
        </div>

        <div className="flex items-center gap-2">
          {ordered.length > 0 && (
            <button
              type="button"
              onClick={onAutoFixDub}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-semibold text-black transition-colors hover:bg-white/85"
            >
              <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
              Auto-Fix Dub
            </button>
          )}
          <span className="font-mono text-[11px] tabular-nums text-white/55">
            {ordered.length} parts
          </span>
        </div>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {ordered.length === 0 ? (
          <div className="flex h-44 flex-col items-center justify-center rounded-xl border border-dashed border-white/20 px-4 text-center">
            <p className="text-xs font-medium text-white/80">
              No transcript cues yet
            </p>
            <p className="mt-1 text-[11px] text-white/50">
              Upload a video to generate part-by-part AI subtitles, locked character voices, and custom mic dubbing.
            </p>
          </div>
        ) : (
          ordered.map((seg, idx) => {
            const speaker = speakersById.get(seg.speakerId);
            const activeProfile: VoiceProfile = speaker?.activeProfile ?? 'Male';
            const preset = VOICE_PRESETS[activeProfile];
            const isActive = activeSegmentIds.has(seg.id);
            const isSelected = seg.id === selectedSegmentId;
            const isAnimalPreserved =
              seg.kind === 'animal_sound' && animalDubMode === 'preserve_sounds';
            const isAmbience = seg.kind === 'sfx_ambience';
            const isRecordingThis = recordingSegId === seg.id;
            const isSavingThis = savingSegId === seg.id;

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
                    <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white/80">
                      Part {idx + 1}
                    </span>
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: isAmbience ? '#647084' : preset.color }}
                      aria-hidden="true"
                    />
                    <span className="truncate text-xs font-semibold text-white">
                      {isAmbience
                        ? seg.soundLabel || 'Ambience / Foley'
                        : hideSpeakers
                        ? 'Synced Voice Line'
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

                  {!isAmbience && speaker && !hideSpeakers && (
                    <div className="flex items-center gap-1.5">
                      {seg.customRecorded && (
                        <span className="rounded-md bg-white px-2 py-0.5 text-[10px] font-bold text-black">
                          {seg.recordedBy || 'My Voice'}
                        </span>
                      )}
                      <span className="shrink-0 rounded-md border border-white/15 bg-black px-2 py-0.5 font-mono text-[10px] font-medium text-white/75">
                        {speaker.activeProfile} · {speaker.customVoice || preset.geminiVoice}
                      </span>
                    </div>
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

                {/* Cue Footer: Emotion · Status · Part-by-Part Voice Actions */}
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
                      {isSavingThis
                        ? 'Saving voice…'
                        : seg.status === 'ready'
                        ? seg.customRecorded
                          ? 'Custom Dub'
                          : 'Synced'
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
                    <div className="flex flex-wrap items-center gap-1.5">
                      {seg.audioBase64 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPreviewSegment(seg.id);
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded border border-white/25 bg-black px-2 text-[11px] font-medium text-white hover:bg-white hover:text-black"
                          aria-label={`Play dubbed audio for part ${idx + 1}`}
                        >
                          {isActive ? (
                            <Volume2 className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <Play className="h-3 w-3" aria-hidden="true" />
                          )}
                          Play
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isSavingThis}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleToggleRecord(seg.id);
                        }}
                        aria-label={
                          isRecordingThis
                            ? `Stop recording part ${idx + 1}`
                            : `Record your voice for part ${idx + 1}`
                        }
                        className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-semibold transition-colors ${
                          isRecordingThis
                            ? 'border-red-400 bg-red-600 text-white'
                            : 'border-white/25 bg-black text-white hover:bg-white hover:text-black'
                        } disabled:opacity-40`}
                      >
                        {isRecordingThis ? (
                          <>
                            <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                            Stop {recordSeconds}s
                          </>
                        ) : (
                          <>
                            <Mic className="h-3 w-3" aria-hidden="true" />
                            Record
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={isSavingThis}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenClipUpload(seg.id);
                        }}
                        aria-label={`Upload voice clip for part ${idx + 1}`}
                        className="inline-flex h-7 items-center gap-1 rounded border border-white/25 bg-black px-2 text-[11px] font-medium text-white hover:bg-white hover:text-black disabled:opacity-40"
                      >
                        <Upload className="h-3 w-3" aria-hidden="true" />
                        Clip
                      </button>

                      {seg.customRecorded ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRevertPartToAi(seg.id);
                          }}
                          aria-label={`Switch part ${idx + 1} back to AI voice`}
                          className="inline-flex h-7 items-center gap-1 rounded bg-white px-2 text-[11px] font-semibold text-black hover:bg-white/85"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          AI Voice
                        </button>
                      ) : (
                        (!isAnimalPreserved || seg.kind === 'speech') && (
                          <button
                            type="button"
                            disabled={seg.status === 'synthesizing' || !seg.translatedText.trim()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onResynthesizeSegment(seg.id);
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded bg-white px-2 text-[11px] font-semibold text-black hover:bg-white/85 disabled:opacity-40"
                            aria-label={`Re-synthesize part ${idx + 1}`}
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${seg.status === 'synthesizing' ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            Re-dub
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>

                {voiceError && voiceError.segId === seg.id && (
                  <div className="mt-2 flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-950/35 px-2 py-1.5 text-[11px] text-amber-200">
                    <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{voiceError.message}</span>
                  </div>
                )}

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
