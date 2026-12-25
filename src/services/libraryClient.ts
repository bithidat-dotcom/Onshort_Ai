import {
  computeUploadPercent,
  sanitizeHeaderText,
  type ProtectedPlaybackSession,
  type ServerVideoRecord,
} from '../utils/libraryFormat';
import type { DubSegment, Speaker } from '../types/dubbing';

export interface LibraryUploadProgress {
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  stage: 'uploading' | 'separating_audio' | 'extracting_frames' | 'processing' | 'done';
}

export interface SavedDubBundle {
  targetLanguageCode: string;
  targetLanguageName: string;
  sourceLanguage: string;
  recommendedSfxPreset: string;
  speakers: Speaker[];
  segments: (DubSegment & { audioCacheKey?: string })[];
  updatedAt?: number;
}

export async function fetchLibraryVideos(): Promise<ServerVideoRecord[]> {
  const resp = await fetch('/api/library', { cache: 'no-store' });
  if (!resp.ok) return [];
  const data = await resp.json();
  return Array.isArray(data?.videos) ? (data.videos as ServerVideoRecord[]) : [];
}

export async function fetchProtectedSession(videoId: string): Promise<ProtectedPlaybackSession> {
  const resp = await fetch(`/api/library/${encodeURIComponent(videoId)}/session`, {
    cache: 'no-store',
  });
  if (!resp.ok) {
    throw new Error('Could not open protected video playback session.');
  }
  return (await resp.json()) as ProtectedPlaybackSession;
}

export async function fetchSavedDub(
  videoId: string,
  langCode: string
): Promise<SavedDubBundle | null> {
  const resp = await fetch(
    `/api/library/${encodeURIComponent(videoId)}/dub?lang=${encodeURIComponent(langCode)}`,
    { cache: 'no-store' }
  );
  if (!resp.ok) return null;
  const data = await resp.json();
  if (!data || data.cached === false) return null;
  return ((data.bundle ?? data) as SavedDubBundle) || null;
}

export async function saveVideoDub(videoId: string, bundle: SavedDubBundle): Promise<boolean> {
  const resp = await fetch(`/api/library/${encodeURIComponent(videoId)}/dub`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bundle),
  });
  return resp.ok;
}

export async function fetchCatalogDubCache(
  catalogId: string,
  langCode: string
): Promise<SavedDubBundle | null> {
  const resp = await fetch(
    `/api/dub/catalog-cache/${encodeURIComponent(catalogId)}/${encodeURIComponent(langCode)}`,
    { cache: 'no-store' }
  );
  if (!resp.ok) return null;
  const data = await resp.json();
  if (!data || data.cached === false) return null;
  return ((data.bundle ?? data) as SavedDubBundle) || null;
}

export async function saveCatalogDubCache(
  catalogId: string,
  langCode: string,
  bundle: SavedDubBundle
): Promise<void> {
  await fetch(
    `/api/dub/catalog-cache/${encodeURIComponent(catalogId)}/${encodeURIComponent(langCode)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bundle),
    }
  ).catch(() => undefined);
}

export async function updateLibraryVideoMeta(
  videoId: string,
  updates: Partial<{
    title: string;
    visibility: 'public' | 'private';
    targetLanguage: string;
    sourceLanguage: string;
    sfxPreset: string;
  }>
): Promise<ServerVideoRecord | null> {
  const resp = await fetch(`/api/library/${encodeURIComponent(videoId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  return (data?.video as ServerVideoRecord) || null;
}

export function uploadVideoToLibrary(
  file: File,
  meta: {
    title: string;
    description?: string;
    category: 'movie' | 'kdrama' | 'short' | 'upload';
    visibility?: 'public' | 'private';
    aspectRatio: '16:9' | '9:16';
    targetLanguage: string;
    sfxPreset: string;
    tags?: string;
    ownerName?: string;
  },
  onProgress?: (progress: LibraryUploadProgress) => void
): Promise<ServerVideoRecord> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let stageTimer: number | null = null;
    const clearStageTimer = () => {
      if (stageTimer !== null) {
        window.clearTimeout(stageTimer);
        stageTimer = null;
      }
    };

    xhr.open('POST', '/api/library/upload', true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', sanitizeHeaderText(file.name, 120));
    xhr.setRequestHeader('X-Title', sanitizeHeaderText(meta.title, 120));
    xhr.setRequestHeader('X-Description', sanitizeHeaderText(meta.description || '', 500));
    xhr.setRequestHeader('X-Category', meta.category);
    xhr.setRequestHeader('X-Visibility', meta.visibility || 'public');
    xhr.setRequestHeader('X-Aspect-Ratio', meta.aspectRatio);
    xhr.setRequestHeader('X-Target-Language', sanitizeHeaderText(meta.targetLanguage, 48));
    xhr.setRequestHeader('X-Sfx-Preset', sanitizeHeaderText(meta.sfxPreset, 48));
    xhr.setRequestHeader('X-Tags', sanitizeHeaderText(meta.tags || '', 160));
    xhr.setRequestHeader('X-Owner-Name', sanitizeHeaderText(meta.ownerName || 'Onshort User', 80));

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = computeUploadPercent(ev.loaded, ev.total);
        onProgress?.({
          percent: pct,
          loadedBytes: ev.loaded,
          totalBytes: ev.total,
          stage: pct >= 100 ? 'separating_audio' : 'uploading',
        });
      }
    };

    xhr.upload.onload = () => {
      onProgress?.({
        percent: 100,
        loadedBytes: file.size,
        totalBytes: file.size,
        stage: 'separating_audio',
      });
      stageTimer = window.setTimeout(() => {
        onProgress?.({
          percent: 100,
          loadedBytes: file.size,
          totalBytes: file.size,
          stage: 'extracting_frames',
        });
      }, 900);
    };

    xhr.onload = () => {
      clearStageTimer();
      try {
        const parsed = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && parsed?.video) {
          onProgress?.({
            percent: 100,
            loadedBytes: file.size,
            totalBytes: file.size,
            stage: 'done',
          });
          resolve(parsed.video as ServerVideoRecord);
          return;
        }
        reject(new Error(parsed?.error || `Upload failed with status ${xhr.status}`));
      } catch {
        reject(new Error('Invalid server response during upload.'));
      }
    };

    xhr.onerror = () => {
      clearStageTimer();
      reject(new Error('Network error while uploading video to Onshort server.'));
    };

    xhr.onabort = () => {
      clearStageTimer();
      reject(new Error('Upload was cancelled.'));
    };

    xhr.send(file);
  });
}

export async function toggleServerVideoLike(
  videoId: string,
  liked: boolean
): Promise<number | null> {
  const resp = await fetch(`/api/library/${encodeURIComponent(videoId)}/like`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ liked }),
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  return typeof data?.likesCount === 'number' ? data.likesCount : null;
}

export async function analyzeServerVideoChunk(params: {
  videoId: string;
  targetLanguage: string;
  chunkIndex: number;
  chunkStartSec: number;
  chunkDurationSec: number;
  knownSpeakers: Array<{ id: string; label: string; profile: string; voice?: string }>;
}) {
  const resp = await fetch(
    `/api/library/${encodeURIComponent(params.videoId)}/analyze-internal`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetLanguage: params.targetLanguage,
        chunkIndex: params.chunkIndex,
        chunkStartSec: params.chunkStartSec,
        chunkDurationSec: params.chunkDurationSec,
        knownSpeakers: params.knownSpeakers,
      }),
    }
  );
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || `Chunk ${params.chunkIndex + 1} analysis failed.`);
  }
  return data;
}

export async function translateMultiLanguagesWithHio2(params: {
  targetLanguages: Array<{ code: string; name: string }>;
  segments: Array<{
    id: string;
    kind: string;
    emotion: string;
    durationSec: number;
    originalText: string;
  }>;
}): Promise<Array<{ code: string; translations: Array<{ id: string; translatedText: string }> }>> {
  const resp = await fetch('/api/hio2/translate-multi', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!resp.ok) return [];
  const data = await resp.json();
  return Array.isArray(data?.byLanguage) ? data.byLanguage : [];
}

export async function deleteLibraryVideoById(id: string): Promise<boolean> {
  const resp = await fetch(`/api/library/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!resp.ok) return false;
  const data = await resp.json();
  return Boolean(data?.removed);
}
