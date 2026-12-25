export type TranscodeMode = 'direct' | 'remux' | 'transcode';

export interface MediaStreamSummary {
  videoCodec: string;
  audioCodec: string;
  width: number;
  height: number;
  durationSec: number;
  audioTracks: Array<{ index: number; language: string; title: string; codec: string }>;
  subtitleTracks: Array<{ index: number; language: string; title: string; codec: string }>;
}

const ALWAYS_UNIVERSAL_EXTS = new Set([
  '.mkv',
  '.avi',
  '.flv',
  '.wmv',
  '.ts',
  '.mts',
  '.m2ts',
  '.mpg',
  '.mpeg',
  '.3gp',
  '.vob',
  '.rmvb',
]);

export const UNIVERSAL_VIDEO_EXTENSIONS = [
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.avi',
  '.flv',
  '.wmv',
  '.m4v',
  '.3gp',
  '.ts',
  '.mts',
  '.m2ts',
  '.mpg',
  '.mpeg',
  '.ogv',
];

const BROWSER_SAFE_VIDEO_CODECS = new Set(['h264', 'vp8', 'vp9', 'av1']);
const BROWSER_SAFE_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);

export function getFileExtension(fileName: string): string {
  const clean = (fileName || '').trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx) : '';
}

export function shouldAutoUseUniversalEngine(fileName: string, mimeType = ''): boolean {
  const ext = getFileExtension(fileName);
  if (ALWAYS_UNIVERSAL_EXTS.has(ext)) return true;
  const mt = (mimeType || '').toLowerCase();
  if (
    mt.includes('matroska') ||
    mt.includes('x-msvideo') ||
    mt.includes('x-flv') ||
    mt.includes('x-ms-wmv') ||
    mt.includes('mp2t') ||
    mt.includes('3gpp') ||
    mt.includes('quicktime')
  ) {
    return true;
  }
  return false;
}

export function chooseTranscodeMode(
  videoCodec: string,
  audioCodec: string,
  containerExt: string
): TranscodeMode {
  const vc = (videoCodec || '').toLowerCase();
  const ac = (audioCodec || '').toLowerCase();
  const ext = (containerExt || '').toLowerCase();

  const videoOk = BROWSER_SAFE_VIDEO_CODECS.has(vc);
  const audioOk = !ac || BROWSER_SAFE_AUDIO_CODECS.has(ac);

  if ((ext === '.mp4' || ext === '.m4v' || ext === '.webm') && videoOk && audioOk) {
    return 'direct';
  }
  if (vc === 'h264' && (ext === '.mkv' || ext === '.mov' || ext === '.ts' || ext === '.m2ts' || ext === '.avi' || ext === '.flv' || ext === '.m4v' || ext === '.mp4')) {
    return 'remux';
  }
  return 'transcode';
}

export function formatResolutionLabel(width: number, height: number): string {
  if (!width || !height) return 'SD';
  const maxDim = Math.max(width, height);
  if (maxDim >= 3800) return '4K';
  if (maxDim >= 2500) return '2K';
  if (maxDim >= 1800) return '1080p';
  if (maxDim >= 1200) return '720p';
  if (maxDim >= 800) return '480p';
  return `${width}×${height}`;
}

export function formatCodecBadge(info: MediaStreamSummary | null): string {
  if (!info) return 'Universal Engine';
  const parts: string[] = [];
  if (info.videoCodec) parts.push(info.videoCodec.toUpperCase());
  if (info.audioCodec) parts.push(info.audioCodec.toUpperCase());
  if (info.width && info.height) parts.push(formatResolutionLabel(info.width, info.height));
  return parts.join(' · ') || 'Universal Engine';
}
