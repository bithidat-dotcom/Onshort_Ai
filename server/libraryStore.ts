import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import { getFileExtension } from '../src/utils/mediaCompat.ts';
import {
  cleanVideoTitle,
  type ProtectedPlaybackSession,
  type ServerVideoRecord,
} from '../src/utils/libraryFormat.ts';
import { formatFrameFileName, planFrameExtraction } from '../src/utils/protectedEngine.ts';
import { probeMediaFile } from './mediaEngine.ts';

const DATA_ROOT = path.resolve(process.cwd(), 'data');
const LIBRARY_ROOT = path.join(DATA_ROOT, 'library');
const DUB_CACHE_ROOT = path.join(DATA_ROOT, 'dub_cache');
const CATALOG_DUB_ROOT = path.join(DATA_ROOT, 'catalog_dubs');
const INDEX_FILE = path.join(LIBRARY_ROOT, 'videos.json');
const MAX_UPLOAD_BYTES = 260 * 1024 * 1024;
const ID_PATTERN = /^[a-f0-9-]{36}$/;
const SAFE_LANG_PATTERN = /^[a-z0-9_-]{2,20}$/i;
const SAFE_HASH_PATTERN = /^[a-f0-9]{16,64}$/;
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

// Ephemeral HMAC key if env var not set; rotates cleanly on server restart.
const VAULT_SECRET =
  process.env.ONSHORT_VAULT_SECRET || crypto.randomBytes(32).toString('hex');

interface StoredEntry
  extends Omit<ServerVideoRecord, 'sessionUrl' | 'posterUrl' | 'audioUrl' | 'audioPlayUrl'> {
  ext: string;
  hasAudio: boolean;
  posterFileName?: string;
  dubAudioFileName?: string;
  playAudioFileName?: string;
  framesDirName: string;
  chunksDirName?: string;
  segmentCount?: number;
  videoCodec?: string;
}

export interface StoredDubPayload {
  targetLanguageCode: string;
  targetLanguageName: string;
  sourceLanguage: string;
  recommendedSfxPreset: string;
  speakers: unknown[];
  segments: Array<Record<string, unknown> & { id?: string; audioCacheKey?: string; audioBase64?: string }>;
  updatedAt: number;
}

function ensureRoots(): void {
  fs.mkdirSync(LIBRARY_ROOT, { recursive: true });
  fs.mkdirSync(DUB_CACHE_ROOT, { recursive: true });
  fs.mkdirSync(CATALOG_DUB_ROOT, { recursive: true });
}

function decodeHeader(value: unknown, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

function runFfmpeg(args: string[], timeoutMs = 180_000): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Video engine processing timed out.'));
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
  });
}

function probeDurationSync(filePath: string): number {
  try {
    const out = spawnSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', filePath],
      { encoding: 'utf8', timeout: 5000 }
    );
    const val = Number((out.stdout || '').trim());
    return Number.isFinite(val) && val > 0 ? Number(val.toFixed(2)) : 0;
  } catch {
    return 0;
  }
}

function probeDimsSync(filePath: string): { width: number; height: number } {
  try {
    const out = spawnSync(
      'ffprobe',
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', filePath],
      { encoding: 'utf8', timeout: 5000 }
    );
    const [w, h] = (out.stdout || '').trim().split('x').map(Number);
    if (w > 0 && h > 0) return { width: w, height: h };
  } catch {
    // ignore
  }
  return { width: 540, height: 960 };
}

function countExtractedFrames(framesDir: string): number {
  try {
    return fs
      .readdirSync(framesDir)
      .filter((name) => name.startsWith('f_') && name.endsWith('.jpg')).length;
  } catch {
    return 0;
  }
}

function countChunks(chunksDir: string): number {
  try {
    if (!fs.existsSync(path.join(chunksDir, 'init.mp4'))) return 0;
    return fs
      .readdirSync(chunksDir)
      .filter((name) => name.startsWith('seg_') && name.endsWith('.m4s')).length;
  } catch {
    return 0;
  }
}

function listSavedDubLangs(videoDir: string): string[] {
  try {
    const dubDir = path.join(videoDir, 'dub');
    if (!fs.existsSync(dubDir)) return [];
    return fs
      .readdirSync(dubDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''));
  } catch {
    return [];
  }
}

function writePerVideoMeta(entry: StoredEntry): void {
  const dir = path.join(LIBRARY_ROOT, entry.id);
  if (!fs.existsSync(dir)) return;
  try {
    const metaPath = path.join(dir, 'meta.json');
    fs.writeFileSync(metaPath, JSON.stringify(entry, null, 2), 'utf8');
  } catch {
    // best effort
  }
}

function recoverFolderEntry(id: string): StoredEntry | null {
  if (!ID_PATTERN.test(id)) return null;
  const dir = path.join(LIBRARY_ROOT, id);
  const framesDir = path.join(dir, 'frames');
  if (!fs.existsSync(framesDir)) return null;

  const metaPath = path.join(dir, 'meta.json');
  if (fs.existsSync(metaPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as StoredEntry;
      if (parsed && parsed.id === id) return parsed;
    } catch {
      // fall through to disk reconstruction
    }
  }

  const framesCount = countExtractedFrames(framesDir);
  if (framesCount <= 0) return null;

  const hasDubWav = fs.existsSync(path.join(dir, 'audio_dub.wav'));
  const hasPlayM4a = fs.existsSync(path.join(dir, 'audio_play.m4a'));
  const hasPoster = fs.existsSync(path.join(dir, 'poster.jpg'));
  const chunksDir = path.join(dir, 'chunks');
  const segmentCount = countChunks(chunksDir);

  let durationSec = 0;
  if (hasDubWav) durationSec = probeDurationSync(path.join(dir, 'audio_dub.wav'));
  else if (hasPlayM4a) durationSec = probeDurationSync(path.join(dir, 'audio_play.m4a'));
  if (!durationSec) durationSec = Math.max(2, Number((framesCount / 8).toFixed(2)));

  const fps = durationSec > 0 ? Math.max(1, Math.round((framesCount / durationSec) * 10) / 10) : 8;
  const firstFramePath = path.join(framesDir, formatFrameFileName(1));
  const dims = fs.existsSync(firstFramePath)
    ? probeDimsSync(firstFramePath)
    : { width: 540, height: 960 };
  const aspectRatio: '16:9' | '9:16' = dims.height >= dims.width ? '9:16' : '16:9';

  let sizeBytes = 0;
  try {
    sizeBytes = fs.statSync(dir).mtimeMs ? framesCount * 35_000 : 1_000_000;
  } catch {
    sizeBytes = 1_000_000;
  }
  const stat = fs.statSync(framesDir);

  const recovered: StoredEntry = {
    id,
    title: `Uploaded Video ${id.slice(0, 6)}`,
    description: '',
    category: aspectRatio === '9:16' ? 'short' : 'upload',
    visibility: 'public',
    aspectRatio,
    sourceLanguage: 'Auto-detected',
    targetLanguage: 'Spanish',
    sfxPreset: 'none',
    tags: '',
    ownerName: 'Onshort Creator',
    fileName: `${id}.mp4`,
    mimeType: 'application/x-onshort-frames',
    sizeBytes,
    durationSec,
    width: dims.width,
    height: dims.height,
    hasPoster,
    protectedMode: true,
    framesCount,
    fps,
    segmentCount,
    videoCodec: 'video/mp4; codecs="avc1.42E01E"',
    audioSeparated: hasDubWav || hasPlayM4a,
    createdAt: Math.round(stat.birthtimeMs || stat.mtimeMs || Date.now()),
    ext: '.mp4',
    hasAudio: hasDubWav || hasPlayM4a,
    posterFileName: hasPoster ? 'poster.jpg' : undefined,
    dubAudioFileName: hasDubWav ? 'audio_dub.wav' : undefined,
    playAudioFileName: hasPlayM4a ? 'audio_play.m4a' : undefined,
    framesDirName: 'frames',
    chunksDirName: segmentCount > 0 ? 'chunks' : undefined,
  };
  writePerVideoMeta(recovered);
  return recovered;
}

function readIndex(): StoredEntry[] {
  ensureRoots();
  let entries: StoredEntry[] = [];
  if (fs.existsSync(INDEX_FILE)) {
    try {
      const raw = fs.readFileSync(INDEX_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) entries = parsed as StoredEntry[];
    } catch {
      entries = [];
    }
  }

  // Self-heal: verify entries exist on disk AND recover any valid vault folders missing from videos.json
  const byId = new Map<string, StoredEntry>();
  for (const e of entries) {
    if (!e?.id || !ID_PATTERN.test(e.id)) continue;
    const framesDir = path.join(LIBRARY_ROOT, e.id, e.framesDirName || 'frames');
    if (fs.existsSync(framesDir)) {
      byId.set(e.id, e);
    }
  }

  let recoveredAny = byId.size !== entries.length;
  try {
    for (const name of fs.readdirSync(LIBRARY_ROOT)) {
      if (!ID_PATTERN.test(name) || byId.has(name)) continue;
      const rec = recoverFolderEntry(name);
      if (rec) {
        byId.set(name, rec);
        recoveredAny = true;
      }
    }
  } catch {
    // ignore scan errors
  }

  const merged = Array.from(byId.values());
  if (recoveredAny) {
    try {
      writeIndex(merged);
    } catch {
      // ignore
    }
  }
  return merged;
}

function writeIndex(entries: StoredEntry[]): void {
  ensureRoots();
  const tmp = `${INDEX_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(entries, null, 2), 'utf8');
  fs.renameSync(tmp, INDEX_FILE);
}

function signPlaybackToken(videoId: string, expiresAt: number): string {
  const payload = `${videoId}.${expiresAt}`;
  const sig = crypto
    .createHmac('sha256', VAULT_SECRET)
    .update(payload)
    .digest('base64url');
  return `${expiresAt}.${sig}`;
}

function verifyPlaybackToken(videoId: string, token: unknown): boolean {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const expected = signPlaybackToken(videoId, exp);
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function toPublicRecord(entry: StoredEntry): ServerVideoRecord {
  const dir = path.join(LIBRARY_ROOT, entry.id);
  const dubLanguages = listSavedDubLangs(dir);
  const segmentCount =
    typeof entry.segmentCount === 'number'
      ? entry.segmentCount
      : countChunks(path.join(dir, entry.chunksDirName || 'chunks'));
  const {
    ext: _ext,
    posterFileName: _post,
    dubAudioFileName: _dub,
    playAudioFileName: _play,
    framesDirName: _frames,
    chunksDirName: _chunks,
    hasAudio: _ha,
    ...rest
  } = entry;
  return {
    ...rest,
    likesCount: Math.max(0, Number(entry.likesCount) || 0),
    protectedMode: true,
    segmentCount,
    videoCodec: entry.videoCodec || 'video/mp4; codecs="avc1.42E01E"',
    dubLanguages,
    sessionUrl: `/api/library/${entry.id}/session`,
    posterUrl: entry.hasPoster ? `/api/library/${entry.id}/poster` : null,
    audioUrl: `/api/library/${entry.id}/audio`,
    audioPlayUrl: entry.playAudioFileName ? `/api/library/${entry.id}/audio-play` : null,
  };
}

function findEntry(id: string): StoredEntry | undefined {
  if (!ID_PATTERN.test(id)) return undefined;
  return readIndex().find((e) => e.id === id);
}

export function listLibraryVideos(): ServerVideoRecord[] {
  const entries = readIndex().filter((entry) => {
    if (!ID_PATTERN.test(entry.id)) return false;
    const framesDir = path.join(LIBRARY_ROOT, entry.id, entry.framesDirName || 'frames');
    return entry.framesCount > 0 && fs.existsSync(framesDir);
  });
  return entries
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map(toPublicRecord);
}

export async function handleLibraryUpload(req: Request, res: Response): Promise<void> {
  ensureRoots();

  const rawFileName = decodeHeader(req.headers['x-file-name'], 'video.mp4');
  const safeBase =
    path
      .basename(rawFileName)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 120) || 'video.mp4';
  const ext = getFileExtension(safeBase) || '.mp4';

  const title = cleanVideoTitle(decodeHeader(req.headers['x-title']), rawFileName);
  const description = decodeHeader(req.headers['x-description']).slice(0, 500);
  const catRaw = decodeHeader(req.headers['x-category'], 'upload');
  const category = (
    ['movie', 'kdrama', 'short', 'upload'].includes(catRaw) ? catRaw : 'upload'
  ) as StoredEntry['category'];
  const visibility =
    decodeHeader(req.headers['x-visibility'], 'public') === 'private' ? 'private' : 'public';
  const aspectRaw = decodeHeader(req.headers['x-aspect-ratio'], '9:16');
  const aspectHint: '16:9' | '9:16' = aspectRaw === '16:9' ? '16:9' : '9:16';
  const targetLanguage = decodeHeader(req.headers['x-target-language'], 'Spanish').slice(0, 48);
  const sfxPreset = decodeHeader(req.headers['x-sfx-preset'], 'none').slice(0, 48);
  const tags = decodeHeader(req.headers['x-tags']).slice(0, 160);
  const ownerName = decodeHeader(req.headers['x-owner-name'], 'Onshort Creator').slice(0, 80);

  const id = crypto.randomUUID();
  const dir = path.join(LIBRARY_ROOT, id);
  const framesDirName = 'frames';
  const chunksDirName = 'chunks';
  const framesDir = path.join(dir, framesDirName);
  const chunksDir = path.join(dir, chunksDirName);
  fs.mkdirSync(framesDir, { recursive: true });
  fs.mkdirSync(chunksDir, { recursive: true });
  const tempSourcePath = path.join(dir, `_staging${ext}`);

  try {
    // Sector 1: Stream upload into temporary staging file (deleted once vaulted)
    let totalBytes = 0;
    await new Promise<void>((resolve, reject) => {
      const out = fs.createWriteStream(tempSourcePath);
      req.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_UPLOAD_BYTES) {
          out.destroy();
          req.destroy();
          reject(new Error('File exceeds the 260 MB server vault limit.'));
        }
      });
      req.on('error', reject);
      out.on('error', reject);
      out.on('finish', resolve);
      req.pipe(out);
    });

    if (totalBytes <= 0) {
      throw new Error('Uploaded video file was empty.');
    }

    // Sector 2: Probe container metadata
    let durationSec = 10;
    let width = aspectHint === '9:16' ? 540 : 720;
    let height = aspectHint === '9:16' ? 960 : 405;
    let hasAudio = true;
    let videoCodecName = '';

    try {
      const summary = await probeMediaFile(tempSourcePath);
      durationSec = summary.durationSec > 0 ? summary.durationSec : 10;
      width = summary.width || width;
      height = summary.height || height;
      hasAudio = summary.audioTracks.length > 0;
      videoCodecName = (summary.videoCodec || '').toLowerCase();
    } catch {
      // Keep safe defaults
    }

    const detectedAspect: '16:9' | '9:16' =
      height > 0 && width > 0 ? (height > width ? '9:16' : '16:9') : aspectHint;

    const plan = planFrameExtraction(durationSec, detectedAspect);
    const patternPath = path.join(framesDir, 'f_%05d.jpg');
    const dubWavPath = path.join(dir, 'audio_dub.wav');
    const playM4aPath = path.join(dir, 'audio_play.m4a');
    const m3u8Path = path.join(chunksDir, 'stream.m3u8');
    const segPattern = path.join(chunksDir, 'seg_%04d.m4s');

    // Run audio separation + protected MSE H.264 chunking + frame-by-frame extraction in parallel!
    const audioPromises = hasAudio
      ? [
          runFfmpeg(
            ['-y', '-i', tempSourcePath, '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', dubWavPath],
            120_000
          ).catch(() => 1),
          runFfmpeg(
            [
              '-y',
              '-i',
              tempSourcePath,
              '-vn',
              '-c:a',
              'aac',
              '-b:a',
              '128k',
              '-ac',
              '2',
              '-ar',
              '48000',
              '-movflags',
              '+faststart',
              playM4aPath,
            ],
            120_000
          ).catch(() => 1),
        ]
      : [Promise.resolve(1), Promise.resolve(1)];

    const canCopyH264 = videoCodecName === 'h264' && (ext === '.mp4' || ext === '.mov' || ext === '.m4v');
    const chunkPromise = (async () => {
      const argsCopy = [
        '-y',
        '-i',
        tempSourcePath,
        '-an',
        '-c:v',
        canCopyH264 ? 'copy' : 'libx264',
        ...(canCopyH264 ? [] : ['-preset', 'ultrafast', '-crf', '24', '-pix_fmt', 'yuv420p']),
        '-f',
        'hls',
        '-hls_segment_type',
        'fmp4',
        '-hls_fmp4_init_filename',
        'init.mp4',
        '-hls_time',
        '2',
        '-hls_list_size',
        '0',
        '-hls_segment_filename',
        segPattern,
        m3u8Path,
      ];
      let c = await runFfmpeg(argsCopy, 180_000).catch(() => 1);
      if (c !== 0 && canCopyH264) {
        // Fallback transcode if stream-copy H.264 failed on irregular GOPs
        c = await runFfmpeg(
          [
            '-y',
            '-i',
            tempSourcePath,
            '-an',
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v',
            'libx264',
            '-preset',
            'ultrafast',
            '-crf',
            '24',
            '-pix_fmt',
            'yuv420p',
            '-f',
            'hls',
            '-hls_segment_type',
            'fmp4',
            '-hls_fmp4_init_filename',
            'init.mp4',
            '-hls_time',
            '2',
            '-hls_list_size',
            '0',
            '-hls_segment_filename',
            segPattern,
            m3u8Path,
          ],
          180_000
        ).catch(() => 1);
      }
      return c;
    })();

    const framePromise = runFfmpeg(
      [
        '-y',
        '-i',
        tempSourcePath,
        '-an',
        '-vf',
        `fps=${plan.fps},scale=trunc(min(${plan.maxWidth}\\,iw)/2)*2:-2`,
        '-q:v',
        String(plan.jpegQuality),
        '-frames:v',
        String(plan.expectedFrames),
        patternPath,
      ],
      180_000
    ).catch(() => 1);

    const [dubCode, playCode, _chunkCode, _frameCode] = await Promise.all([
      audioPromises[0],
      audioPromises[1],
      chunkPromise,
      framePromise,
    ]);

    const dubAudioFileName =
      dubCode === 0 && fs.existsSync(dubWavPath) && fs.statSync(dubWavPath).size > 100
        ? 'audio_dub.wav'
        : undefined;
    const playAudioFileName =
      playCode === 0 && fs.existsSync(playM4aPath) && fs.statSync(playM4aPath).size > 100
        ? 'audio_play.m4a'
        : undefined;
    const audioSeparated = Boolean(dubAudioFileName || playAudioFileName);

    const segmentCount = countChunks(chunksDir);
    const framesCount = countExtractedFrames(framesDir);
    if (framesCount === 0 && segmentCount === 0) {
      throw new Error('Video engine could not process frames or stream segments from this file.');
    }

    // Pick a crisp poster frame
    const posterFileName = 'poster.jpg';
    const posterPath = path.join(dir, posterFileName);
    const pickPosterIdx = framesCount > 6 ? Math.min(framesCount, Math.ceil(plan.fps)) : 1;
    const pickedFrame = path.join(framesDir, formatFrameFileName(pickPosterIdx));
    let hasPoster = false;
    if (fs.existsSync(pickedFrame)) {
      fs.copyFileSync(pickedFrame, posterPath);
      hasPoster = true;
    }

    // Sector 5: Privacy Shield — delete raw uploaded file so NO downloadable MP4 stays on disk
    try {
      if (fs.existsSync(tempSourcePath)) {
        fs.unlinkSync(tempSourcePath);
      }
    } catch {
      // Best effort cleanup
    }

    const entry: StoredEntry = {
      id,
      title,
      description,
      category,
      visibility,
      aspectRatio: detectedAspect,
      sourceLanguage: 'Auto-detected',
      targetLanguage,
      sfxPreset,
      tags,
      ownerName,
      fileName: safeBase,
      mimeType: 'application/x-onshort-frames',
      sizeBytes: totalBytes,
      durationSec: Number(durationSec.toFixed(2)),
      width,
      height,
      hasPoster,
      protectedMode: true,
      framesCount,
      fps: plan.fps,
      segmentCount,
      videoCodec: 'video/mp4; codecs="avc1.42E01E"',
      audioSeparated,
      likesCount: 0,
      createdAt: Date.now(),
      ext,
      hasAudio: Boolean(playAudioFileName || dubAudioFileName),
      posterFileName: hasPoster ? posterFileName : undefined,
      dubAudioFileName,
      playAudioFileName,
      framesDirName,
      chunksDirName: segmentCount > 0 ? chunksDirName : undefined,
    };

    writePerVideoMeta(entry);
    const existing = readIndex().filter((e) => e.id !== entry.id);
    writeIndex([entry, ...existing]);

    res.status(201).json({
      video: toPublicRecord(entry),
      engine: {
        sectors: {
          uploaded: true,
          audioSeparated,
          framesExtracted: framesCount > 0,
          mseSegmentsReady: segmentCount > 0,
          rawSourceRemoved: !fs.existsSync(tempSourcePath),
        },
        framesCount,
        segmentCount,
        fps: plan.fps,
      },
    });
  } catch (err) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to process video in Onshort vault engine.',
    });
  }
}

export function updateLibraryMeta(req: Request, res: Response, id: string): void {
  const entry = findEntry(id);
  if (!entry) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const updated: StoredEntry = {
    ...entry,
    title:
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : entry.title,
    visibility:
      body.visibility === 'private'
        ? 'private'
        : body.visibility === 'public'
        ? 'public'
        : entry.visibility,
    targetLanguage:
      typeof body.targetLanguage === 'string' && body.targetLanguage.trim()
        ? body.targetLanguage.trim().slice(0, 48)
        : entry.targetLanguage,
    sourceLanguage:
      typeof body.sourceLanguage === 'string' && body.sourceLanguage.trim()
        ? body.sourceLanguage.trim().slice(0, 48)
        : entry.sourceLanguage,
    sfxPreset:
      typeof body.sfxPreset === 'string'
        ? body.sfxPreset.trim().slice(0, 48)
        : entry.sfxPreset,
  };
  writePerVideoMeta(updated);
  const all = readIndex().map((e) => (e.id === id ? updated : e));
  writeIndex(all);
  res.json({ video: toPublicRecord(updated) });
}

export function toggleLibraryLike(req: Request, res: Response, id: string): void {
  const entry = findEntry(id);
  if (!entry) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }
  const liked = Boolean(req.body?.liked);
  const prevCount = Math.max(0, Number(entry.likesCount) || 0);
  const nextCount = liked ? prevCount + 1 : Math.max(0, prevCount - 1);
  const updated: StoredEntry = {
    ...entry,
    likesCount: nextCount,
  };
  writePerVideoMeta(updated);
  const all = readIndex().map((e) => (e.id === id ? updated : e));
  writeIndex(all);
  res.json({ likesCount: nextCount, video: toPublicRecord(updated) });
}

export function createPlaybackSession(_req: Request, res: Response, id: string): void {
  const entry = findEntry(id);
  if (!entry) {
    res.status(404).json({ error: 'Protected video not found.' });
    return;
  }
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const token = signPlaybackToken(entry.id, expiresAt);
  const encoded = encodeURIComponent(token);
  const chunksDir = path.join(LIBRARY_ROOT, entry.id, entry.chunksDirName || 'chunks');
  const segCount = countChunks(chunksDir);

  const session: ProtectedPlaybackSession = {
    id: entry.id,
    token,
    expiresAt,
    fps: entry.fps,
    framesCount: entry.framesCount,
    segmentCount: segCount,
    videoCodec: entry.videoCodec || 'video/mp4; codecs="avc1.42E01E"',
    durationSec: entry.durationSec,
    width: entry.width,
    height: entry.height,
    hasAudio: Boolean(entry.playAudioFileName),
    audioPlayUrl: entry.playAudioFileName
      ? `/api/library/${entry.id}/audio-play?t=${encoded}`
      : null,
    initUrl: segCount > 0 ? `/api/library/${entry.id}/init?t=${encoded}` : null,
    segUrlTemplate: segCount > 0 ? `/api/library/${entry.id}/seg/{index}?t=${encoded}` : null,
    frameUrlTemplate: `/api/library/${entry.id}/frame/{index}?t=${encoded}`,
    posterUrl: entry.hasPoster ? `/api/library/${entry.id}/poster` : null,
  };
  res.setHeader('Cache-Control', 'private, no-store');
  res.json(session);
}

export function serveProtectedInitSegment(req: Request, res: Response, id: string): void {
  const entry = findEntry(id);
  if (!entry) {
    res.status(404).end();
    return;
  }
  if (!verifyPlaybackToken(entry.id, req.query.t)) {
    res.status(403).json({ error: 'Invalid or expired stream token.' });
    return;
  }
  const initPath = path.join(LIBRARY_ROOT, entry.id, entry.chunksDirName || 'chunks', 'init.mp4');
  if (!fs.existsSync(initPath)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'private, no-store');
  fs.createReadStream(initPath).pipe(res);
}

export function serveProtectedMediaSegment(
  req: Request,
  res: Response,
  id: string,
  rawIndex: string
): void {
  const entry = findEntry(id);
  if (!entry) {
    res.status(404).end();
    return;
  }
  if (!verifyPlaybackToken(entry.id, req.query.t)) {
    res.status(403).json({ error: 'Invalid or expired segment token.' });
    return;
  }
  const idx = Number(rawIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx > 5000) {
    res.status(404).end();
    return;
  }
  const segName = `seg_${String(idx).padStart(4, '0')}.m4s`;
  const segPath = path.join(LIBRARY_ROOT, entry.id, entry.chunksDirName || 'chunks', segName);
  if (!fs.existsSync(segPath)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'video/iso.segment');
  res.setHeader('Cache-Control', 'private, no-store');
  fs.createReadStream(segPath).pipe(res);
}

export function serveProtectedFrame(
  req: Request,
  res: Response,
  id: string,
  rawIndex: string
): void {
  const entry = findEntry(id);
  if (!entry) {
    res.status(404).end();
    return;
  }
  if (!verifyPlaybackToken(entry.id, req.query.t)) {
    res.status(403).json({ error: 'Invalid or expired playback token.' });
    return;
  }
  const idx = Number(rawIndex);
  if (!Number.isInteger(idx) || idx < 1 || idx > entry.framesCount) {
    res.status(404).end();
    return;
  }
  const framePath = path.join(
    LIBRARY_ROOT,
    entry.id,
    entry.framesDirName || 'frames',
    formatFrameFileName(idx)
  );
  if (!fs.existsSync(framePath)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(framePath).pipe(res);
}

export function serveProtectedPlayAudio(req: Request, res: Response, id: string): void {
  const entry = findEntry(id);
  if (!entry || !entry.playAudioFileName) {
    res.status(404).json({ error: 'Separated audio track not found.' });
    return;
  }
  if (!verifyPlaybackToken(entry.id, req.query.t)) {
    res.status(403).json({ error: 'Invalid or expired audio token.' });
    return;
  }
  const filePath = path.join(LIBRARY_ROOT, entry.id, entry.playAudioFileName);
  if (!fs.existsSync(filePath)) {
    res.status(404).end();
    return;
  }

  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const rangeHeader = req.headers.range;

  if (rangeHeader) {
    const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
    if (!match) {
      res.status(416).end();
      return;
    }
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
    if (start >= totalSize || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': 'audio/mp4',
      'Content-Disposition': 'inline',
      'Cache-Control': 'private, no-store',
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Length': totalSize,
    'Accept-Ranges': 'bytes',
    'Content-Type': 'audio/mp4',
    'Content-Disposition': 'inline',
    'Cache-Control': 'private, no-store',
  });
  fs.createReadStream(filePath).pipe(res);
}

export function serveLibraryPoster(_req: Request, res: Response, id: string): void {
  const entry = findEntry(id);
  if (!entry || !entry.posterFileName) {
    res.status(404).end();
    return;
  }
  const posterPath = path.join(LIBRARY_ROOT, entry.id, entry.posterFileName);
  if (!fs.existsSync(posterPath)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  fs.createReadStream(posterPath).pipe(res);
}

export async function serveLibraryAudio(req: Request, res: Response, id: string): Promise<void> {
  const entry = findEntry(id);
  if (!entry) {
    res.status(404).json({ error: 'Saved video not found.' });
    return;
  }
  if (!entry.dubAudioFileName) {
    res.status(404).json({ error: 'No separated audio track for this video.' });
    return;
  }
  const dubPath = path.join(LIBRARY_ROOT, entry.id, entry.dubAudioFileName);
  if (!fs.existsSync(dubPath)) {
    res.status(404).json({ error: 'Separated audio missing on server.' });
    return;
  }

  const startSec = req.query.start !== undefined ? Number(req.query.start) : NaN;
  const durationSec = req.query.duration !== undefined ? Number(req.query.duration) : NaN;

  if (!Number.isFinite(startSec) || !Number.isFinite(durationSec) || durationSec <= 0) {
    const wav = fs.readFileSync(dubPath);
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', wav.length);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(wav);
    return;
  }

  const slicePath = path.join(LIBRARY_ROOT, entry.id, `_slice_${Date.now()}.wav`);
  try {
    const code = await runFfmpeg(
      [
        '-y',
        '-ss',
        String(Math.max(0, startSec)),
        '-t',
        String(Math.min(120, Math.max(0.5, durationSec))),
        '-i',
        dubPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-f',
        'wav',
        slicePath,
      ],
      20_000
    );
    if (code !== 0 || !fs.existsSync(slicePath)) {
      res.status(500).json({ error: 'Could not slice separated audio sector.' });
      return;
    }
    const wav = fs.readFileSync(slicePath);
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', wav.length);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(wav);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to read audio sector.',
    });
  } finally {
    try {
      if (fs.existsSync(slicePath)) fs.unlinkSync(slicePath);
    } catch {
      // ignore
    }
  }
}

export async function sliceLibraryAudioChunkBase64(
  id: string,
  startSec: number,
  durationSec: number
): Promise<{ audioBase64: string; totalDurationSec: number }> {
  const entry = findEntry(id);
  if (!entry) {
    throw new Error('Saved video not found.');
  }
  const dubPath = entry.dubAudioFileName
    ? path.join(LIBRARY_ROOT, entry.id, entry.dubAudioFileName)
    : '';
  const playPath = entry.playAudioFileName
    ? path.join(LIBRARY_ROOT, entry.id, entry.playAudioFileName)
    : '';
  const sourceAudioPath =
    dubPath && fs.existsSync(dubPath)
      ? dubPath
      : playPath && fs.existsSync(playPath)
      ? playPath
      : '';

  if (!sourceAudioPath) {
    throw new Error('This video does not contain a readable separated audio track.');
  }

  const safeStart = Math.max(0, Number(startSec) || 0);
  const safeDur = Math.min(120, Math.max(0.5, Number(durationSec) || 18));
  const slicePath = path.join(
    LIBRARY_ROOT,
    entry.id,
    `_internal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.wav`
  );
  try {
    const code = await runFfmpeg(
      [
        '-y',
        '-ss',
        String(safeStart),
        '-t',
        String(safeDur),
        '-i',
        sourceAudioPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-f',
        'wav',
        slicePath,
      ],
      20_000
    );
    if (code !== 0 || !fs.existsSync(slicePath)) {
      throw new Error('Failed to read internal separated audio track.');
    }
    const wav = fs.readFileSync(slicePath);
    if (wav.length <= 44) {
      throw new Error('Separated audio track is empty.');
    }
    return {
      audioBase64: wav.toString('base64'),
      totalDurationSec: entry.durationSec || safeDur,
    };
  } finally {
    try {
      if (fs.existsSync(slicePath)) fs.unlinkSync(slicePath);
    } catch {
      // ignore
    }
  }
}

// Persistent Dub Audio Cache Helpers (shared across server videos & catalog)
export function makeDubCacheKey(parts: {
  text: string;
  voice: string;
  bcp47: string;
  style: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(`${parts.voice}|${parts.bcp47}|${parts.style}|${parts.text.trim()}`)
    .digest('hex')
    .slice(0, 32);
}

export function readCachedDubWav(cacheKey: string): string | null {
  if (!SAFE_HASH_PATTERN.test(cacheKey)) return null;
  ensureRoots();
  const filePath = path.join(DUB_CACHE_ROOT, `${cacheKey}.wav`);
  if (!fs.existsSync(filePath)) return null;
  try {
    return fs.readFileSync(filePath).toString('base64');
  } catch {
    return null;
  }
}

export function writeCachedDubWav(cacheKey: string, wavBuffer: Buffer): void {
  if (!SAFE_HASH_PATTERN.test(cacheKey)) return;
  ensureRoots();
  const filePath = path.join(DUB_CACHE_ROOT, `${cacheKey}.wav`);
  try {
    fs.writeFileSync(filePath, wavBuffer);
  } catch {
    // ignore
  }
}

function hydrateSegmentsAudio(
  segments: StoredDubPayload['segments']
): StoredDubPayload['segments'] {
  return segments.map((seg) => {
    if (typeof seg.audioBase64 === 'string' && seg.audioBase64.length > 64) {
      return seg;
    }
    if (typeof seg.audioCacheKey === 'string') {
      const b64 = readCachedDubWav(seg.audioCacheKey);
      if (b64) {
        return { ...seg, audioBase64: b64 };
      }
    }
    return seg;
  });
}

function dehydrateSegmentsAudio(
  segments: StoredDubPayload['segments']
): StoredDubPayload['segments'] {
  return segments.map((seg) => {
    const copy = { ...seg };
    if (typeof copy.audioBase64 === 'string' && copy.audioBase64.length > 64) {
      const buf = Buffer.from(copy.audioBase64, 'base64');
      const key =
        typeof copy.audioCacheKey === 'string' && SAFE_HASH_PATTERN.test(copy.audioCacheKey)
          ? copy.audioCacheKey
          : crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
      writeCachedDubWav(key, buf);
      copy.audioCacheKey = key;
      delete copy.audioBase64;
    }
    return copy;
  });
}

export function saveLibraryDub(
  id: string,
  langCode: string,
  payload: StoredDubPayload
): boolean {
  const entry = findEntry(id);
  if (!entry || !SAFE_LANG_PATTERN.test(langCode)) return false;
  const dubDir = path.join(LIBRARY_ROOT, entry.id, 'dub');
  fs.mkdirSync(dubDir, { recursive: true });
  const cleanPayload: StoredDubPayload = {
    ...payload,
    targetLanguageCode: langCode,
    segments: dehydrateSegmentsAudio(Array.isArray(payload.segments) ? payload.segments : []),
    updatedAt: Date.now(),
  };
  fs.writeFileSync(path.join(dubDir, `${langCode}.json`), JSON.stringify(cleanPayload, null, 2), 'utf8');

  // Update entry language & sourceLanguage if newly detected
  if (payload.sourceLanguage || payload.targetLanguageName || payload.recommendedSfxPreset) {
    const updated: StoredEntry = {
      ...entry,
      sourceLanguage: payload.sourceLanguage || entry.sourceLanguage,
      targetLanguage: payload.targetLanguageName || entry.targetLanguage,
      sfxPreset: payload.recommendedSfxPreset || entry.sfxPreset,
    };
    writePerVideoMeta(updated);
    writeIndex(readIndex().map((e) => (e.id === id ? updated : e)));
  }
  return true;
}

export function getLibraryDub(id: string, langCode: string): StoredDubPayload | null {
  const entry = findEntry(id);
  if (!entry || !SAFE_LANG_PATTERN.test(langCode)) return null;
  const filePath = path.join(LIBRARY_ROOT, entry.id, 'dub', `${langCode}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as StoredDubPayload;
    return {
      ...raw,
      segments: hydrateSegmentsAudio(Array.isArray(raw.segments) ? raw.segments : []),
    };
  } catch {
    return null;
  }
}

export function saveCatalogDub(catalogId: string, langCode: string, payload: StoredDubPayload): void {
  const safeCat = catalogId.replace(/[^a-z0-9_-]/gi, '').slice(0, 64);
  if (!safeCat || !SAFE_LANG_PATTERN.test(langCode)) return;
  ensureRoots();
  const dir = path.join(CATALOG_DUB_ROOT, safeCat);
  fs.mkdirSync(dir, { recursive: true });
  const cleanPayload: StoredDubPayload = {
    ...payload,
    targetLanguageCode: langCode,
    segments: dehydrateSegmentsAudio(Array.isArray(payload.segments) ? payload.segments : []),
    updatedAt: Date.now(),
  };
  fs.writeFileSync(path.join(dir, `${langCode}.json`), JSON.stringify(cleanPayload, null, 2), 'utf8');
}

export function getCatalogDub(catalogId: string, langCode: string): StoredDubPayload | null {
  const safeCat = catalogId.replace(/[^a-z0-9_-]/gi, '').slice(0, 64);
  if (!safeCat || !SAFE_LANG_PATTERN.test(langCode)) return null;
  ensureRoots();
  const filePath = path.join(CATALOG_DUB_ROOT, safeCat, `${langCode}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as StoredDubPayload;
    return {
      ...raw,
      segments: hydrateSegmentsAudio(Array.isArray(raw.segments) ? raw.segments : []),
    };
  } catch {
    return null;
  }
}

export function blockDirectVideoDownload(_req: Request, res: Response): void {
  res.status(403).json({
    error: 'Direct video downloads are disabled. Onshort streams protected encrypted segments only.',
  });
}

export function deleteLibraryVideo(id: string): boolean {
  if (!ID_PATTERN.test(id)) return false;
  const entries = readIndex();
  const dir = path.join(LIBRARY_ROOT, id);
  const exists = entries.some((e) => e.id === id) || fs.existsSync(dir);
  if (!exists) return false;
  const next = entries.filter((e) => e.id !== id);
  writeIndex(next);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
  return true;
}
