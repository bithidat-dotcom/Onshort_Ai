import { resolveApiUrl } from '../utils/apiConfig';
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

export interface BackendHealthStatus {
  ok: boolean;
  vaultSupported: boolean;
  geminiConfigured: boolean;
  authSupported: boolean;
}

function normalizeServerRecord(vid: ServerVideoRecord): ServerVideoRecord {
  return {
    ...vid,
    sessionUrl: resolveApiUrl(vid.sessionUrl),
    posterUrl: vid.posterUrl ? resolveApiUrl(vid.posterUrl) : null,
    audioUrl: resolveApiUrl(vid.audioUrl),
    audioPlayUrl: vid.audioPlayUrl ? resolveApiUrl(vid.audioPlayUrl) : null,
  };
}

function normalizeProtectedSession(session: ProtectedPlaybackSession): ProtectedPlaybackSession {
  return {
    ...session,
    audioPlayUrl: session.audioPlayUrl ? resolveApiUrl(session.audioPlayUrl) : null,
    initUrl: session.initUrl ? resolveApiUrl(session.initUrl) : null,
    segUrlTemplate: session.segUrlTemplate ? resolveApiUrl(session.segUrlTemplate) : null,
    frameUrlTemplate: resolveApiUrl(session.frameUrlTemplate),
    posterUrl: session.posterUrl ? resolveApiUrl(session.posterUrl) : null,
  };
}

function clearLegacyClientVault(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem('onshort_client_vault_v1');
    }
  } catch {
    // ignore storage errors
  }
}

export async function checkBackendHealth(): Promise<BackendHealthStatus> {
  try {
    const resp = await fetch(resolveApiUrl('/api/health'), { cache: 'no-store' });
    if (!resp.ok) {
      return { ok: false, vaultSupported: false, geminiConfigured: false, authSupported: false };
    }
    const data = await resp.json();
    return {
      ok: Boolean(data?.ok),
      vaultSupported: Boolean(data?.vaultSupported),
      geminiConfigured: Boolean(data?.geminiConfigured),
      authSupported: Boolean(data?.authSupported),
    };
  } catch {
    return { ok: false, vaultSupported: false, geminiConfigured: false, authSupported: false };
  }
}

export async function fetchLibraryVideos(): Promise<ServerVideoRecord[]> {
  clearLegacyClientVault();
  try {
    const resp = await fetch(resolveApiUrl('/api/library'), { cache: 'no-store' });
    if (!resp.ok) return [];
    const data = await resp.json();
    if (!Array.isArray(data?.videos)) return [];
    return (data.videos as ServerVideoRecord[]).map(normalizeServerRecord);
  } catch {
    return [];
  }
}

export async function fetchProtectedSession(videoId: string): Promise<ProtectedPlaybackSession> {
  const resp = await fetch(resolveApiUrl(`/api/library/${encodeURIComponent(videoId)}/session`), {
    cache: 'no-store',
  });
  if (!resp.ok) {
    throw new Error('Could not open protected video playback session.');
  }
  const data = (await resp.json()) as ProtectedPlaybackSession;
  return normalizeProtectedSession(data);
}

export async function fetchSavedDub(
  videoId: string,
  langCode: string
): Promise<SavedDubBundle | null> {
  try {
    const resp = await fetch(
      resolveApiUrl(`/api/library/${encodeURIComponent(videoId)}/dub?lang=${encodeURIComponent(langCode)}`),
      { cache: 'no-store' }
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data || data.cached === false) return null;
    return ((data.bundle ?? data) as SavedDubBundle) || null;
  } catch {
    return null;
  }
}

export async function saveVideoDub(videoId: string, bundle: SavedDubBundle): Promise<boolean> {
  try {
    const resp = await fetch(resolveApiUrl(`/api/library/${encodeURIComponent(videoId)}/dub`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bundle),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function fetchCatalogDubCache(
  catalogId: string,
  langCode: string
): Promise<SavedDubBundle | null> {
  try {
    const resp = await fetch(
      resolveApiUrl(`/api/dub/catalog-cache/${encodeURIComponent(catalogId)}/${encodeURIComponent(langCode)}`),
      { cache: 'no-store' }
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data || data.cached === false) return null;
    return ((data.bundle ?? data) as SavedDubBundle) || null;
  } catch {
    return null;
  }
}

export async function saveCatalogDubCache(
  catalogId: string,
  langCode: string,
  bundle: SavedDubBundle
): Promise<void> {
  await fetch(
    resolveApiUrl(`/api/dub/catalog-cache/${encodeURIComponent(catalogId)}/${encodeURIComponent(langCode)}`),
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
  try {
    const resp = await fetch(resolveApiUrl(`/api/library/${encodeURIComponent(videoId)}`), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    return data?.video ? normalizeServerRecord(data.video as ServerVideoRecord) : null;
  } catch {
    return null;
  }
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

    const failWithCode = (message: string, code: string) => {
      const err = new Error(message) as Error & { code?: string };
      err.code = code;
      reject(err);
    };

    xhr.open('POST', resolveApiUrl('/api/library/upload'), true);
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
          resolve(normalizeServerRecord(parsed.video as ServerVideoRecord));
          return;
        }
        if (xhr.status === 404 || xhr.status === 501) {
          failWithCode(
            parsed?.error ||
              'Onshort media server is not connected on this host. Connect Google Cloud Sync or configure your media server URL.',
            'VAULT_UNAVAILABLE'
          );
          return;
        }
        failWithCode(parsed?.error || `Upload failed with status ${xhr.status}.`, 'UPLOAD_FAILED');
      } catch {
        failWithCode(`Upload failed with unexpected server response (${xhr.status}).`, 'UPLOAD_FAILED');
      }
    };

    xhr.onerror = () => {
      clearStageTimer();
      failWithCode(
        'Network interrupted while uploading. Your video stays saved in the background queue and will retry automatically.',
        'NETWORK_ERROR'
      );
    };

    xhr.onabort = () => {
      clearStageTimer();
      failWithCode('Upload was cancelled.', 'ABORTED');
    };

    xhr.send(file);
  });
}

export async function toggleServerVideoLike(
  videoId: string,
  liked: boolean
): Promise<number | null> {
  try {
    const resp = await fetch(resolveApiUrl(`/api/library/${encodeURIComponent(videoId)}/like`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ liked }),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    return typeof data?.likesCount === 'number' ? data.likesCount : null;
  } catch {
    return null;
  }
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
    resolveApiUrl(`/api/library/${encodeURIComponent(params.videoId)}/analyze-internal`),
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
  try {
    const resp = await fetch(resolveApiUrl('/api/hio2/translate-multi'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data?.byLanguage) ? data.byLanguage : [];
  } catch {
    return [];
  }
}

export async function deleteLibraryVideoById(id: string): Promise<boolean> {
  try {
    const resp = await fetch(resolveApiUrl(`/api/library/${encodeURIComponent(id)}`), {
      method: 'DELETE',
    });
    if (!resp.ok) return false;
    const data = await resp.json();
    return Boolean(data?.removed);
  } catch {
    return false;
  }
}
