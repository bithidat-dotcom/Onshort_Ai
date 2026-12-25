import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  formatGeminiError,
  isGeminiConfigured,
} from './server/gemini.ts';
import {
  mountSharedApiRoutes,
  runAnalyzeMediaWithGemini,
  sanitizeString,
} from './server/geminiRoutes.ts';
import {
  deleteMediaSession,
  extractAudioWav,
  getMediaSession,
  handleMediaImport,
  streamMediaWithRanges,
} from './server/mediaEngine.ts';
import {
  blockDirectVideoDownload,
  createPlaybackSession,
  deleteLibraryVideo,
  getCatalogDub,
  getLibraryDub,
  handleLibraryUpload,
  listLibraryVideos,
  makeDubCacheKey,
  readCachedDubWav,
  saveCatalogDub,
  saveLibraryDub,
  serveLibraryAudio,
  serveLibraryPoster,
  serveProtectedFrame,
  serveProtectedInitSegment,
  serveProtectedMediaSegment,
  serveProtectedPlayAudio,
  sliceLibraryAudioChunkBase64,
  toggleLibraryLike,
  updateLibraryMeta,
  writeCachedDubWav,
} from './server/libraryStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_PROFILES = new Set(['Male', 'Female', 'Child', 'Animal']);
const ALLOWED_MEDIA_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp3',
  'audio/mpeg',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/aac',
  'audio/flac',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
]);

const DEFAULT_VOICES: Record<string, string> = {
  Male: 'Charon',
  Female: 'Kore',
  Child: 'Zephyr',
  Animal: 'Puck',
};

const ALLOWED_VOICES = new Set(['Charon', 'Fenrir', 'Kore', 'Zephyr', 'Puck']);

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function safeJsonParse<T>(rawText: string | undefined): T {
  const cleaned = (rawText || '{}')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  return JSON.parse(cleaned || '{}') as T;
}

function estimateWavDurationSec(base64Data: string): number | null {
  try {
    const buf = Buffer.from(base64Data, 'base64');
    if (buf.length < 44) return null;
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
      return null;
    }
    const byteRate = buf.readUInt32LE(28);
    if (!byteRate || byteRate <= 0) return null;
    let offset = 12;
    while (offset + 8 <= buf.length) {
      const chunkId = buf.toString('ascii', offset, offset + 4);
      const chunkSize = buf.readUInt32LE(offset + 4);
      if (chunkId === 'data') {
        return Number((chunkSize / byteRate).toFixed(3));
      }
      offset += 8 + chunkSize + (chunkSize % 2);
    }
    return Number(((buf.length - 44) / byteRate).toFixed(3));
  } catch {
    return null;
  }
}

function buildStylePrompt(
  profile: string,
  emotion: string,
  energy: string,
  customStyle: string,
  animalDubMode: string,
  kind: string
): string {
  const parts: string[] = [];

  if (customStyle) {
    parts.push(customStyle);
  } else if (profile === 'Male') {
    parts.push('Natural adult male voice with clear resonance and authentic conversational pacing');
  } else if (profile === 'Female') {
    parts.push('Natural adult female voice with warmth, expressive inflection, and clear pacing');
  } else if (profile === 'Child') {
    parts.push('Youthful bright child voice around age 7 to 10 with playful natural cadence');
  } else {
    parts.push(
      kind === 'animal_sound' && animalDubMode === 'stylized_dub'
        ? 'Expressive animated talking pet character voice with playful lively bursts'
        : 'Stylized expressive animal character voice, animated and full of personality'
    );
  }

  if (emotion) parts.push(`Emotion: ${emotion}`);
  if (energy === 'energetic') parts.push('High energy and brisk delivery');
  else if (energy === 'calm') parts.push('Calm, gentle, relaxed energy');
  else parts.push('Balanced natural energy');

  return parts.join('. ');
}

const wsClients = new Set<WebSocket>();

function broadcastRealtime(payload: Record<string, unknown>): void {
  const encoded = JSON.stringify(payload);
  for (const client of wsClients) {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(encoded);
      } catch {
        // ignore broken socket cleanup
      }
    }
  }
}

function buildApp() {
  const app = express();
  app.disable('x-powered-by');

  mountSharedApiRoutes(app, {
    runtime: 'node-vault',
    vaultSupported: true,
    cacheHooks: {
      makeCacheKey: makeDubCacheKey,
      readCachedWav: readCachedDubWav,
      writeCachedWav: writeCachedDubWav,
    },
  });

  // Streaming raw upload route for universal system player
  app.post('/api/media/import', (req, res) => {
    void handleMediaImport(req, res);
  });

  app.get('/api/media/:id/info', (req, res) => {
    const session = getMediaSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Media session not found or expired.' });
      return;
    }
    res.json({
      id: session.id,
      fileName: session.originalName,
      mode: session.mode,
      info: session.summary,
    });
  });

  app.get('/api/media/:id/stream', async (req, res) => {
    const session = getMediaSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Media session not found or expired.' });
      return;
    }
    const audioIdx = Number.isFinite(Number(req.query.audio)) ? Number(req.query.audio) : 0;
    try {
      await streamMediaWithRanges(req, res, session, audioIdx);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to stream video.',
        });
      }
    }
  });

  app.get('/api/media/:id/audio', async (req, res) => {
    const session = getMediaSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Media session not found or expired.' });
      return;
    }
    const audioIdx = Number.isFinite(Number(req.query.audio)) ? Number(req.query.audio) : 0;
    const startSec = req.query.start !== undefined ? Number(req.query.start) : undefined;
    const durationSec = req.query.duration !== undefined ? Number(req.query.duration) : undefined;
    try {
      const wav = await extractAudioWav(session, audioIdx, startSec, durationSec);
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Content-Length', wav.length);
      res.setHeader('Cache-Control', 'no-store');
      res.send(wav);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to extract audio.',
      });
    }
  });

  app.delete('/api/media/:id', (req, res) => {
    const removed = deleteMediaSession(req.params.id);
    res.json({ removed });
  });

  // Persistent protected server video vault + publishable library
  app.get('/api/library', (_req, res) => {
    res.json({ videos: listLibraryVideos() });
  });

  app.post('/api/library/upload', async (req, res) => {
    await handleLibraryUpload(req, res);
    if (res.statusCode >= 200 && res.statusCode < 300) {
      broadcastRealtime({ type: 'library:updated', action: 'upload' });
    }
  });

  app.get('/api/library/:id/stream', (req, res) => {
    blockDirectVideoDownload(req, res);
  });

  app.get('/api/library/:id/session', (req, res) => {
    createPlaybackSession(req, res, req.params.id);
  });

  app.get('/api/library/:id/init', (req, res) => {
    serveProtectedInitSegment(req, res, req.params.id);
  });

  app.get('/api/library/:id/seg/:index', (req, res) => {
    serveProtectedMediaSegment(req, res, req.params.id, req.params.index);
  });

  app.get('/api/library/:id/frame/:index', (req, res) => {
    serveProtectedFrame(req, res, req.params.id, req.params.index);
  });

  app.get('/api/library/:id/audio-play', (req, res) => {
    serveProtectedPlayAudio(req, res, req.params.id);
  });

  app.get('/api/library/:id/poster', (req, res) => {
    serveLibraryPoster(req, res, req.params.id);
  });

  app.get('/api/library/:id/audio', (req, res) => {
    void serveLibraryAudio(req, res, req.params.id);
  });

  app.delete('/api/library/:id', (req, res) => {
    const removed = deleteLibraryVideo(req.params.id);
    if (removed) {
      broadcastRealtime({ type: 'library:updated', videoId: req.params.id, action: 'delete' });
    }
    res.json({ removed });
  });

  app.use(express.json({ limit: '45mb' }));

  app.patch('/api/library/:id', (req, res) => {
    updateLibraryMeta(req, res, req.params.id);
    if (res.statusCode >= 200 && res.statusCode < 300) {
      broadcastRealtime({ type: 'library:updated', videoId: req.params.id, action: 'update' });
    }
  });

  app.post('/api/library/:id/like', (req, res) => {
    toggleLibraryLike(req, res, req.params.id);
    if (res.statusCode >= 200 && res.statusCode < 300) {
      broadcastRealtime({ type: 'library:updated', videoId: req.params.id, action: 'update' });
    }
  });

  app.get('/api/library/:id/dub', (req, res) => {
    const lang = sanitizeString(req.query.lang, 20) || 'es';
    const data = getLibraryDub(req.params.id, lang);
    if (!data) {
      res.json({ cached: false, bundle: null });
      return;
    }
    res.json({ cached: true, bundle: data });
  });

  app.post('/api/library/:id/dub', (req, res) => {
    const lang = sanitizeString(req.body?.targetLanguageCode, 20) || 'es';
    const ok = saveLibraryDub(req.params.id, lang, {
      targetLanguageCode: lang,
      targetLanguageName: sanitizeString(req.body?.targetLanguageName, 48) || 'Spanish',
      sourceLanguage: sanitizeString(req.body?.sourceLanguage, 48) || 'Auto-detected',
      recommendedSfxPreset: sanitizeString(req.body?.recommendedSfxPreset, 40) || 'none',
      speakers: Array.isArray(req.body?.speakers) ? req.body.speakers : [],
      segments: Array.isArray(req.body?.segments) ? req.body.segments : [],
      updatedAt: Date.now(),
    });
    if (!ok) {
      res.status(404).json({ error: 'Could not save dubbing data for video.' });
      return;
    }
    broadcastRealtime({ type: 'dub:ready', videoId: req.params.id, lang });
    res.json({ saved: true });
  });

  app.get('/api/dub/catalog-cache/:catalogId/:lang', (req, res) => {
    const data = getCatalogDub(req.params.catalogId, req.params.lang);
    if (!data) {
      res.json({ cached: false, bundle: null });
      return;
    }
    res.json({ cached: true, bundle: data });
  });

  app.post('/api/dub/catalog-cache/:catalogId/:lang', (req, res) => {
    saveCatalogDub(req.params.catalogId, req.params.lang, {
      targetLanguageCode: sanitizeString(req.params.lang, 20) || 'es',
      targetLanguageName: sanitizeString(req.body?.targetLanguageName, 48) || 'Spanish',
      sourceLanguage: sanitizeString(req.body?.sourceLanguage, 48) || 'Korean',
      recommendedSfxPreset: sanitizeString(req.body?.recommendedSfxPreset, 40) || 'none',
      speakers: Array.isArray(req.body?.speakers) ? req.body.speakers : [],
      segments: Array.isArray(req.body?.segments) ? req.body.segments : [],
      updatedAt: Date.now(),
    });
    res.json({ saved: true });
  });

  // Ultra-fast server internal-audio chunk analysis (reads separated audio directly from vault without upload roundtrip)
  app.post('/api/library/:id/analyze-internal', async (req, res) => {
    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.',
      });
      return;
    }

    const targetLanguage = sanitizeString(req.body?.targetLanguage, 64) || 'Spanish';
    const chunkIndex = Number.isInteger(req.body?.chunkIndex) ? req.body.chunkIndex : 0;
    const chunkStartSec = Number.isFinite(req.body?.chunkStartSec) ? Number(req.body.chunkStartSec) : 0;
    const chunkDurationSec = Number.isFinite(req.body?.chunkDurationSec)
      ? Math.max(0.5, Math.min(120, Number(req.body.chunkDurationSec)))
      : 18;
    const knownSpeakers = Array.isArray(req.body?.knownSpeakers) ? req.body.knownSpeakers.slice(0, 12) : [];

    try {
      const sliced = await sliceLibraryAudioChunkBase64(req.params.id, chunkStartSec, chunkDurationSec);
      const result = await runAnalyzeMediaWithGemini({
        mediaBase64: sliced.audioBase64,
        mimeType: 'audio/wav',
        targetLanguage,
        chunkIndex,
        chunkStartSec,
        chunkDurationSec,
        knownSpeakers,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  return app;
}

async function main() {
  const app = buildApp();
  const httpServer = http.createServer(app);
  httpServer.requestTimeout = 0;

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtml = path.resolve(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const wss = new WebSocketServer({ noServer: true });
  const heartbeatMap = new WeakMap<WebSocket, boolean>();

  wss.on('connection', (ws) => {
    wsClients.add(ws);
    heartbeatMap.set(ws, true);
    try {
      ws.send(JSON.stringify({ type: 'connected', clientId: crypto.randomUUID(), ts: Date.now() }));
    } catch {
      // ignore
    }

    ws.on('pong', () => {
      heartbeatMap.set(ws, true);
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string };
        if (msg?.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // ignore malformed message
      }
    });

    ws.on('close', () => {
      wsClients.delete(ws);
    });
    ws.on('error', () => {
      wsClients.delete(ws);
    });
  });

  const pingInterval = setInterval(() => {
    for (const ws of wsClients) {
      if (heartbeatMap.get(ws) === false) {
        wsClients.delete(ws);
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      heartbeatMap.set(ws, false);
      try {
        ws.ping();
      } catch {
        wsClients.delete(ws);
      }
    }
  }, 25_000);

  httpServer.on('close', () => clearInterval(pingInterval));

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
      return;
    }
    socket.destroy();
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Onshort server listening on http://localhost:${PORT}`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
