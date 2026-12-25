import { useEffect, useRef, useState } from 'react';
import { X, Upload, Film, Loader2, CheckCircle2, Sparkles } from 'lucide-react';
import { TARGET_LANGUAGES, type TargetLanguage } from '../types/dubbing';
import { validateVideoFile } from '../utils/dubbingLogic';
import { UNIVERSAL_VIDEO_EXTENSIONS } from '../utils/mediaCompat';
import { formatBytes, formatShortDuration } from '../utils/libraryFormat';
import type { LibraryUploadProgress } from '../services/libraryClient';

export interface UploadSubmission {
  file: File;
  title: string;
  targetLanguage: TargetLanguage;
  detectedAspect: '16:9' | '9:16';
}

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  defaultLanguage: TargetLanguage;
  onSubmit: (submission: UploadSubmission, onUploadSaved?: () => void) => Promise<void>;
  serverProgress: LibraryUploadProgress | null;
}

export function UploadModal({
  open,
  onClose,
  defaultLanguage,
  onSubmit,
  serverProgress,
}: UploadModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewDuration, setPreviewDuration] = useState<number>(0);
  const [previewDims, setPreviewDims] = useState<{ w: number; h: number } | null>(null);
  const [detectedAspect, setDetectedAspect] = useState<'16:9' | '9:16'>('9:16');

  const [title, setTitle] = useState('');
  const [targetLanguage, setTargetLanguage] = useState<TargetLanguage>(defaultLanguage);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setError(null);
      setSubmitting(false);
      setTargetLanguage(defaultLanguage);
    }
  }, [open, defaultLanguage]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!open) return null;

  const handleSelectFile = (selected: File) => {
    const check = validateVideoFile(selected);
    if (!check.valid) {
      setError(check.error || 'Unsupported video format.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const url = URL.createObjectURL(selected);
    setError(null);
    setFile(selected);
    setPreviewUrl(url);
    setPreviewDuration(0);
    setPreviewDims(null);
    setTitle(selected.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
  };

  const clearSelectedFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    setPreviewDuration(0);
    setPreviewDims(null);
    setTitle('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Pick a video first.');
      return;
    }
    setError(null);
    setSubmitting(true);
    let closedEarly = false;
    try {
      await onSubmit(
        {
          file,
          title: title.trim() || file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
          targetLanguage,
          detectedAspect,
        },
        () => {
          if (!closedEarly) {
            closedEarly = true;
            setSubmitting(false);
            clearSelectedFile();
            onClose();
          }
        }
      );
      if (!closedEarly) {
        clearSelectedFile();
        onClose();
      }
    } catch (err) {
      if (!closedEarly) {
        setError(err instanceof Error ? err.message : 'Upload failed.');
      }
    } finally {
      if (!closedEarly) {
        setSubmitting(false);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-white/20 bg-[#050505] p-5 pb-8 text-white shadow-2xl sm:rounded-3xl sm:p-6"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/25 sm:hidden" aria-hidden="true" />

        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 id="upload-modal-title" className="text-lg font-bold text-white">
              Upload Video
            </h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-white/60">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {submitting
                ? 'Saving safely — you can close or go Back anytime'
                : 'AI auto-detects voices & keeps uploading in background'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={submitting ? 'Continue upload in background' : 'Close upload dialog'}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 text-white hover:bg-white hover:text-black"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4">
          {file && previewUrl ? (
            <div className="overflow-hidden rounded-2xl border border-white/20 bg-black">
              <div className="relative aspect-video w-full bg-black">
                <video
                  src={previewUrl}
                  controls
                  muted
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    if (Number.isFinite(v.duration) && v.duration > 0) {
                      setPreviewDuration(v.duration);
                    }
                    if (v.videoWidth > 0 && v.videoHeight > 0) {
                      setPreviewDims({ w: v.videoWidth, h: v.videoHeight });
                      setDetectedAspect(v.videoHeight > v.videoWidth ? '9:16' : '16:9');
                    }
                  }}
                  className="h-full w-full object-contain"
                />
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-white/10 px-3.5 py-2.5 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-white">{file.name}</p>
                  <p className="font-mono text-[11px] text-white/60 tabular-nums">
                    {formatBytes(file.size)}
                    {previewDuration > 0 ? ` · ${formatShortDuration(previewDuration)}` : ''}
                    {previewDims ? ` · ${previewDims.w}×${previewDims.h}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={clearSelectedFile}
                  className="shrink-0 rounded-lg border border-white/25 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-white hover:text-black disabled:opacity-40"
                >
                  Change
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) handleSelectFile(dropped);
              }}
              className="flex w-full flex-col items-center rounded-2xl border border-dashed border-white/30 bg-[#0C0C0C] px-5 py-10 text-center transition-colors hover:border-white/60"
            >
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-black">
                <Film className="h-6 w-6" aria-hidden="true" />
              </div>
              <p className="text-sm font-semibold text-white">Tap to choose a video</p>
              <p className="mt-1 text-xs text-white/55">
                MP4, MKV, MOV, AVI, WebM &amp; more
              </p>
            </button>
          )}

          <input
            ref={inputRef}
            type="file"
            accept={['video/*', ...UNIVERSAL_VIDEO_EXTENSIONS].join(',')}
            className="sr-only"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              if (picked) handleSelectFile(picked);
              e.target.value = '';
            }}
            aria-label="Select video file to upload"
          />

          {/* Live Sector-by-Sector Vault Engine Progress */}
          {serverProgress && (
            <div
              role="status"
              className="space-y-2.5 rounded-2xl border border-white/25 bg-[#0F0F0F] p-3.5"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 font-semibold text-white">
                  {serverProgress.stage === 'done' ? (
                    <CheckCircle2 className="h-4 w-4 text-white" aria-hidden="true" />
                  ) : (
                    <Loader2 className="h-4 w-4 animate-spin text-white" aria-hidden="true" />
                  )}
                  {serverProgress.stage === 'uploading'
                    ? 'Sector 1: Uploading to vault…'
                    : serverProgress.stage === 'separating_audio'
                    ? 'Sector 2: Separating audio track…'
                    : serverProgress.stage === 'extracting_frames'
                    ? 'Sector 3: Saving frame-by-frame…'
                    : serverProgress.stage === 'processing'
                    ? 'Shielding video…'
                    : 'Ready! Starting Auto-Dub…'}
                </span>
                <span className="font-mono font-semibold text-white tabular-nums">
                  {serverProgress.percent}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-white transition-all duration-150"
                  style={{ width: `${serverProgress.percent}%` }}
                />
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                <span
                  className={`rounded-md px-2 py-1 text-center font-medium ${
                    serverProgress.percent > 0 ? 'bg-white text-black' : 'bg-white/10 text-white/50'
                  }`}
                >
                  1. Upload
                </span>
                <span
                  className={`rounded-md px-2 py-1 text-center font-medium ${
                    serverProgress.stage === 'separating_audio' ||
                    serverProgress.stage === 'extracting_frames' ||
                    serverProgress.stage === 'done'
                      ? 'bg-white text-black'
                      : 'bg-white/10 text-white/50'
                  }`}
                >
                  2. Audio
                </span>
                <span
                  className={`rounded-md px-2 py-1 text-center font-medium ${
                    serverProgress.stage === 'extracting_frames' || serverProgress.stage === 'done'
                      ? 'bg-white text-black'
                      : 'bg-white/10 text-white/50'
                  }`}
                >
                  3. Frames
                </span>
              </div>
              <p className="font-mono text-[11px] text-white/60 tabular-nums">
                {formatBytes(serverProgress.loadedBytes)} / {formatBytes(serverProgress.totalBytes)} · Anti-download enabled
              </p>
            </div>
          )}

          <div>
            <label htmlFor="up-title" className="mb-1 block text-xs font-medium text-white/75">
              Title
            </label>
            <input
              id="up-title"
              type="text"
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Video title"
              className="h-11 w-full rounded-xl border border-white/20 bg-[#0C0C0C] px-3.5 text-sm text-white placeholder-white/35 focus:border-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="up-lang" className="mb-1 block text-xs font-medium text-white/75">
              Auto-dub language
            </label>
            <select
              id="up-lang"
              value={targetLanguage.code}
              onChange={(e) => {
                const found = TARGET_LANGUAGES.find((l) => l.code === e.target.value);
                if (found) setTargetLanguage(found);
              }}
              className="h-11 w-full rounded-xl border border-white/20 bg-[#0C0C0C] px-3.5 text-sm text-white focus:border-white focus:outline-none"
            >
              {TARGET_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} className="bg-black text-white">
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </div>

          {error && (
            <p role="alert" className="rounded-xl border border-red-500/40 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-200">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting || !file}
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white px-5 text-sm font-bold text-black transition-colors hover:bg-white/90 disabled:opacity-40"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="h-4 w-4" aria-hidden="true" />
            )}
            {submitting
              ? serverProgress
                ? `Uploading ${serverProgress.percent}%…`
                : 'Uploading…'
              : 'Upload & Auto-Dub'}
          </button>
        </div>
      </form>
    </div>
  );
}
