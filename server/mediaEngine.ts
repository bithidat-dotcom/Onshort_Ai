import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  chooseTranscodeMode,
  getFileExtension,
  type MediaStreamSummary,
  type TranscodeMode,
} from '../src/utils/mediaCompat.ts';

const MEDIA_ROOT = path.join(os.tmpdir(), 'onshort-media');
const MAX_MEDIA_BYTES = 260 * 1024 * 1024; // 260 MB server-side guard
const MAX_CACHED_SESSIONS = 10;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const ID_PATTERN = /^[a-f0-9-]{36}$/;

export interface MediaSession {
  id: string;
  originalName: string;
  ext: string;
  sourcePath: string;
  outputs: Map<number, string>; // audioTrackIndex -> transcoded/remuxed mp4 path
  inFlight: Map<number, Promise<string>>;
  summary: MediaStreamSummary;
  mode: TranscodeMode;
  createdAtMs: number;
  lastAccessMs: number;
}

const sessions = new Map<string, MediaSession>();

function ensureMediaRoot(): void {
  fs.mkdirSync(MEDIA_ROOT, { recursive: true });
}

function removeSessionFiles(session: MediaSession): void {
  try {
    fs.rmSync(path.join(MEDIA_ROOT, session.id), { recursive: true, force: true });
  } catch {
    // ignore cleanup failures
  }
}

export function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.lastAccessMs > SESSION_TTL_MS) {
      removeSessionFiles(session);
      sessions.delete(id);
    }
  }
  if (sessions.size > MAX_CACHED_SESSIONS) {
    const oldest = Array.from(sessions.values()).sort(
      (a, b) => a.lastAccessMs - b.lastAccessMs
    );
    while (sessions.size > MAX_CACHED_SESSIONS && oldest.length > 0) {
      const target = oldest.shift()!;
      removeSessionFiles(target);
      sessions.delete(target.id);
    }
  }
}

function runCommand(
  cmd: string,
  args: string[],
  timeoutMs = 180_000
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 4_000_000) stdout = stdout.slice(-4_000_000);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 100_000) stderr = stderr.slice(-100_000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code: code ?? 1 });
    });
  });
}

export async function probeMediaFile(filePath: string): Promise<MediaStreamSummary> {
  const result = await runCommand(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    20_000
  );

  if (result.code !== 0) {
    throw new Error('Could not inspect video streams with built-in media engine.');
  }

  const parsed = JSON.parse(result.stdout || '{}') as {
    format?: { duration?: string };
    streams?: Array<{
      index?: number;
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      duration?: string;
      tags?: { language?: string; title?: string };
    }>;
  };

  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStreams = streams.filter((s) => s.codec_type === 'audio');
  const subtitleStreams = streams.filter((s) => s.codec_type === 'subtitle');

  const durationNum = Number(
    parsed.format?.duration || videoStream?.duration || audioStreams[0]?.duration || 0
  );

  return {
    videoCodec: videoStream?.codec_name || '',
    audioCodec: audioStreams[0]?.codec_name || '',
    width: Number(videoStream?.width || 0),
    height: Number(videoStream?.height || 0),
    durationSec: Number.isFinite(durationNum) && durationNum > 0 ? Number(durationNum.toFixed(2)) : 0,
    audioTracks: audioStreams.map((s, idx) => ({
      index: idx,
      language: s.tags?.language || `Track ${idx + 1}`,
      title: s.tags?.title || '',
      codec: s.codec_name || 'unknown',
    })),
    subtitleTracks: subtitleStreams.map((s, idx) => ({
      index: idx,
      language: s.tags?.language || `Sub ${idx + 1}`,
      title: s.tags?.title || '',
      codec: s.codec_name || 'unknown',
    })),
  };
}

export function isValidMediaId(raw: string): boolean {
  return ID_PATTERN.test(raw);
}

export function getMediaSession(id: string): MediaSession | undefined {
  if (!isValidMediaId(id)) return undefined;
  const session = sessions.get(id);
  if (session) session.lastAccessMs = Date.now();
  return session;
}

export function deleteMediaSession(id: string): boolean {
  const session = sessions.get(id);
  if (!session) return false;
  removeSessionFiles(session);
  sessions.delete(id);
  return true;
}

export async function handleMediaImport(req: Request, res: Response): Promise<void> {
  ensureMediaRoot();
  pruneExpiredSessions();

  const rawName = typeof req.headers['x-file-name'] === 'string'
    ? decodeURIComponent(req.headers['x-file-name'])
    : 'video.mkv';
  const safeBase = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'video.mkv';
  const ext = getFileExtension(safeBase) || '.mkv';

  const id = crypto.randomUUID();
  const dir = path.join(MEDIA_ROOT, id);
  fs.mkdirSync(dir, { recursive: true });
  const sourcePath = path.join(dir, `source${ext}`);

  try {
    await new Promise<void>((resolve, reject) => {
      let bytes = 0;
      const out = fs.createWriteStream(sourcePath);

      req.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_MEDIA_BYTES) {
          out.destroy();
          req.destroy();
          reject(new Error('File exceeds the 260 MB universal playback limit.'));
        }
      });
      req.on('error', reject);
      out.on('error', reject);
      out.on('finish', () => {
        if (bytes < 64) {
          reject(new Error('Uploaded video payload is empty.'));
        } else {
          resolve();
        }
      });
      req.pipe(out);
    });

    const summary = await probeMediaFile(sourcePath);
    if (!summary.videoCodec && !summary.audioCodec) {
      throw new Error('No playable video or audio stream found in this file.');
    }

    const mode = chooseTranscodeMode(summary.videoCodec, summary.audioCodec, ext);
    const session: MediaSession = {
      id,
      originalName: safeBase,
      ext,
      sourcePath,
      outputs: new Map(),
      inFlight: new Map(),
      summary,
      mode,
      createdAtMs: Date.now(),
      lastAccessMs: Date.now(),
    };
    sessions.set(id, session);

    // Pre-prepare default audio track 0 synchronously only if it's fast remux or small file
    // so playback can start immediately with accurate Range seeking.
    const defaultOutputPath = await ensureCompatibleMp4(session, 0);

    res.json({
      id,
      fileName: safeBase,
      mode,
      ready: fs.existsSync(defaultOutputPath),
      streamUrl: `/api/media/${id}/stream?audio=0`,
      audioUrl: `/api/media/${id}/audio?audio=0`,
      info: summary,
    });
  } catch (err) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    const message =
      err instanceof Error ? err.message : 'Built-in media engine could not open this video.';
    res.status(400).json({ error: message });
  }
}

export async function ensureCompatibleMp4(
  session: MediaSession,
  audioTrackIndex = 0
): Promise<string> {
  const safeTrack = Math.max(
    0,
    Math.min(Math.max(0, session.summary.audioTracks.length - 1), audioTrackIndex)
  );

  // Direct passthrough for browser-native MP4/H.264/AAC on track 0
  if (session.mode === 'direct' && safeTrack === 0) {
    return session.sourcePath;
  }

  const cached = session.outputs.get(safeTrack);
  if (cached && fs.existsSync(cached)) {
    return cached;
  }

  const existing = session.inFlight.get(safeTrack);
  if (existing) return existing;

  const outPath = path.join(MEDIA_ROOT, session.id, `compat_a${safeTrack}.mp4`);
  const hasAudio = session.summary.audioTracks.length > 0;
  const effectiveMode =
    session.mode === 'direct' ? 'remux' : session.mode;

  const job = (async () => {
    const baseArgs = ['-y', '-i', session.sourcePath, '-map', '0:v:0'];
    if (hasAudio) {
      baseArgs.push('-map', `0:a:${safeTrack}?`);
    }

    if (effectiveMode === 'remux') {
      baseArgs.push('-c:v', 'copy');
    } else {
      // Universal H.264 baseline/main profile for guaranteed playback in every browser
      baseArgs.push(
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '24',
        '-pix_fmt',
        'yuv420p',
        '-vf',
        'scale=trunc(min(1280\\,iw)/2)*2:-2'
      );
    }

    if (hasAudio) {
      baseArgs.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000');
    } else {
      baseArgs.push('-an');
    }

    baseArgs.push('-movflags', '+faststart', outPath);

    let res = await runCommand('ffmpeg', baseArgs, 240_000);
    // Fallback: if stream-copy remux fails (e.g. odd H.264 bitstream/MKV timestamps), transcode cleanly
    if (res.code !== 0 && effectiveMode === 'remux') {
      const fallbackArgs = ['-y', '-i', session.sourcePath, '-map', '0:v:0'];
      if (hasAudio) fallbackArgs.push('-map', `0:a:${safeTrack}?`);
      fallbackArgs.push(
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '24',
        '-pix_fmt',
        'yuv420p',
        '-vf',
        'scale=trunc(min(1280\\,iw)/2)*2:-2'
      );
      if (hasAudio) {
        fallbackArgs.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000');
      } else {
        fallbackArgs.push('-an');
      }
      fallbackArgs.push('-movflags', '+faststart', outPath);
      res = await runCommand('ffmpeg', fallbackArgs, 240_000);
    }

    if (res.code !== 0 || !fs.existsSync(outPath)) {
      throw new Error('Could not convert this video for built-in playback.');
    }
    session.outputs.set(safeTrack, outPath);
    return outPath;
  })();

  session.inFlight.set(safeTrack, job);
  try {
    return await job;
  } finally {
    session.inFlight.delete(safeTrack);
  }
}

export async function streamMediaWithRanges(
  req: Request,
  res: Response,
  session: MediaSession,
  audioTrackIndex: number
): Promise<void> {
  const filePath = await ensureCompatibleMp4(session, audioTrackIndex);
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const contentType =
    filePath === session.sourcePath && session.ext === '.webm' ? 'video/webm' : 'video/mp4';

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    const start = Number(match[1]);
    const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
    if (start >= totalSize || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Length': totalSize,
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(filePath).pipe(res);
}

export async function extractAudioWav(
  session: MediaSession,
  audioTrackIndex: number,
  startSec?: number,
  durationSec?: number
): Promise<Buffer> {
  const safeTrack = Math.max(
    0,
    Math.min(Math.max(0, session.summary.audioTracks.length - 1), audioTrackIndex)
  );
  if (session.summary.audioTracks.length === 0) {
    throw new Error('This video has no audio track to extract.');
  }

  const outPath = path.join(
    MEDIA_ROOT,
    session.id,
    `audio_a${safeTrack}_${startSec ?? 'all'}_${durationSec ?? 'all'}.wav`
  );

  const args = ['-y'];
  if (Number.isFinite(startSec) && (startSec ?? 0) > 0) {
    args.push('-ss', String(Number(startSec).toFixed(2)));
  }
  args.push('-i', session.sourcePath, '-map', `0:a:${safeTrack}?`, '-vn');
  if (Number.isFinite(durationSec) && (durationSec ?? 0) > 0) {
    args.push('-t', String(Number(durationSec).toFixed(2)));
  }
  args.push('-ac', '1', '-ar', '16000', '-f', 'wav', outPath);

  const res = await runCommand('ffmpeg', args, 90_000);
  if (res.code !== 0 || !fs.existsSync(outPath)) {
    throw new Error('Failed to extract audio track from this video.');
  }
  const buf = fs.readFileSync(outPath);
  try {
    fs.unlinkSync(outPath);
  } catch {
    // ignore
  }
  return buf;
}
