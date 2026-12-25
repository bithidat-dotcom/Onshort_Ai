import { useState } from 'react';
import { X, Download, FileText, AudioLines } from 'lucide-react';
import type { DubSegment, MixSettings, Speaker } from '../types/dubbing';
import { buildSrtContent, buildVttContent } from '../utils/dubbingLogic';
import { renderMixedDubWavBlob, triggerDownload } from '../utils/audioProcessor';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  baseFileName: string;
  targetLangCode: string;
  durationSec: number;
  originalBuffer: AudioBuffer | null;
  dubBuffersById: Map<string, AudioBuffer>;
  segments: DubSegment[];
  speakersById: Map<string, Speaker>;
  mix: MixSettings;
}

export function ExportModal({
  open,
  onClose,
  baseFileName,
  targetLangCode,
  durationSec,
  originalBuffer,
  dubBuffersById,
  segments,
  speakersById,
  mix,
}: ExportModalProps) {
  const [subMode, setSubMode] = useState<'translated' | 'side_by_side' | 'original'>('side_by_side');
  const [renderingWav, setRenderingWav] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  if (!open) return null;

  const safeName = baseFileName.replace(/\.[^.]+$/, '') || 'onshort-project';

  const handleSubtitleExport = (format: 'srt' | 'vtt') => {
    const content =
      format === 'srt'
        ? buildSrtContent(segments, speakersById, subMode)
        : buildVttContent(segments, speakersById, subMode);
    const mime = format === 'srt' ? 'application/x-subrip;charset=utf-8' : 'text/vtt;charset=utf-8';
    triggerDownload(new Blob([content], { type: mime }), `${safeName}.${targetLangCode}.${format}`);
    setExportNote(`Exported ${safeName}.${targetLangCode}.${format}`);
  };

  const handleJsonExport = () => {
    const payload = {
      project: safeName,
      targetLanguage: targetLangCode,
      durationSec,
      speakers: Array.from(speakersById.values()),
      segments: segments.map(({ audioBase64: _unused, ...rest }) => rest),
    };
    triggerDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      `${safeName}.${targetLangCode}.script.json`
    );
    setExportNote(`Exported ${safeName}.${targetLangCode}.script.json`);
  };

  const handleWavExport = async () => {
    setRenderingWav(true);
    setExportNote(null);
    try {
      const wavBlob = await renderMixedDubWavBlob(
        durationSec,
        originalBuffer,
        segments,
        dubBuffersById,
        mix
      );
      triggerDownload(wavBlob, `${safeName}.${targetLangCode}.dub-mix.wav`);
      setExportNote(`Rendered and downloaded ${safeName}.${targetLangCode}.dub-mix.wav`);
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : 'Unable to render audio mix.');
    } finally {
      setRenderingWav(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-dialog-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border border-white/20 bg-black shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/15 px-5 py-4">
          <div>
            <h2 id="export-dialog-title" className="text-base font-semibold text-white">
              Export Dub &amp; Subtitles
            </h2>
            <p className="mt-0.5 text-xs text-white/60">
              Download mixed audio tracks or timed subtitle files
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export dialog"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 text-white transition-colors hover:bg-white hover:text-black"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-5 p-5">
          {/* Mixed Dub WAV */}
          <div className="rounded-xl border border-white/15 bg-[#0A0A0A] p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <AudioLines className="h-4 w-4 text-white" aria-hidden="true" />
                  Mixed Dub Audio Track (.WAV)
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-white/65">
                  Includes original ambience with smooth ducking under speech, preserved animal
                  sounds (if enabled), rate-fitted dub clips, and steady speaker loudness.
                </p>
                <p className="mt-1.5 font-mono text-[11px] tabular-nums text-white/50">
                  {dubBuffersById.size} synthesized cues ready
                </p>
              </div>
              <button
                type="button"
                disabled={renderingWav || (dubBuffersById.size === 0 && !originalBuffer)}
                onClick={handleWavExport}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-white px-3.5 text-xs font-semibold text-black transition-colors hover:bg-white/85 disabled:opacity-45"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {renderingWav ? 'Rendering…' : 'Download WAV'}
              </button>
            </div>
          </div>

          {/* Subtitles */}
          <div className="rounded-xl border border-white/15 bg-[#0A0A0A] p-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
              <FileText className="h-4 w-4 text-white/75" aria-hidden="true" />
              Timed Subtitle Files
            </h3>
            <div className="mt-3 flex rounded-lg border border-white/20 bg-black p-0.5">
              {(
                [
                  { id: 'side_by_side', label: 'Bilingual' },
                  { id: 'translated', label: 'Translated' },
                  { id: 'original', label: 'Original' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSubMode(opt.id)}
                  className={`flex-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    subMode === opt.id
                      ? 'bg-white text-black'
                      : 'text-white/65 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={segments.length === 0}
                onClick={() => handleSubtitleExport('srt')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/25 bg-black px-3 text-xs font-medium text-white hover:bg-white hover:text-black disabled:opacity-40"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                Export .SRT
              </button>
              <button
                type="button"
                disabled={segments.length === 0}
                onClick={() => handleSubtitleExport('vtt')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/25 bg-black px-3 text-xs font-medium text-white hover:bg-white hover:text-black disabled:opacity-40"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                Export .VTT
              </button>
              <button
                type="button"
                disabled={segments.length === 0}
                onClick={handleJsonExport}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/25 bg-black px-3 text-xs font-medium text-white hover:bg-white hover:text-black disabled:opacity-40"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                Export .JSON
              </button>
            </div>
          </div>

          {exportNote && (
            <p className="text-xs text-white/85" role="status">
              {exportNote}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
