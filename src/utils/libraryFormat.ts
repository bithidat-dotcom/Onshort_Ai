export interface ServerVideoRecord {
  id: string;
  title: string;
  description: string;
  category: 'movie' | 'kdrama' | 'short' | 'upload';
  visibility: 'public' | 'private';
  aspectRatio: '16:9' | '9:16';
  sourceLanguage: string;
  targetLanguage: string;
  sfxPreset: string;
  tags: string;
  ownerName: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  hasPoster: boolean;
  protectedMode: boolean;
  framesCount: number;
  fps: number;
  segmentCount?: number;
  videoCodec?: string;
  audioSeparated: boolean;
  dubLanguages?: string[];
  likesCount?: number;
  sessionUrl: string;
  posterUrl: string | null;
  audioUrl: string;
  audioPlayUrl: string | null;
  createdAt: number;
}

export interface ProtectedPlaybackSession {
  id: string;
  token: string;
  expiresAt: number;
  fps: number;
  framesCount: number;
  segmentCount: number;
  videoCodec: string;
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  audioPlayUrl: string | null;
  initUrl: string | null;
  segUrlTemplate: string | null;
  frameUrlTemplate: string; // e.g. /api/library/:id/frame/{index}?t=...
  posterUrl: string | null;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatShortDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function cleanVideoTitle(rawTitle: string | undefined, fileName: string): string {
  const trimmed = (rawTitle || '').trim();
  if (trimmed.length > 0) return trimmed.slice(0, 120);
  return fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 120) || 'Untitled Video';
}

export function sanitizeHeaderText(value: string, maxLen = 200): string {
  return encodeURIComponent(value.trim().slice(0, maxLen));
}

export function computeUploadPercent(loaded: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((loaded / total) * 100)));
}
