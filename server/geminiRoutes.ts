import crypto from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import {
  ai,
  audioAi,
  formatGeminiError,
  isGeminiConfigured,
  isModelInCooldown,
  markModelCooldown,
  synthesizeViaLiveApi,
  withRetry,
} from './gemini';
import {
  getAccountByToken,
  loginAccount,
  registerAccount,
  toggleUserBookmark,
} from './authStore';

export const ALLOWED_PROFILES = new Set(['Male', 'Female', 'Child', 'Animal']);
export const ALLOWED_MEDIA_MIMES = new Set([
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

export const DEFAULT_VOICES: Record<string, string> = {
  Male: 'Charon',
  Female: 'Kore',
  Child: 'Zephyr',
  Animal: 'Puck',
};

export const ALLOWED_VOICES = new Set(['Charon', 'Fenrir', 'Kore', 'Zephyr', 'Puck']);

export function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function safeJsonParse<T>(rawText: string | undefined): T {
  const cleaned = (rawText || '{}')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  return JSON.parse(cleaned || '{}') as T;
}

export function estimateWavDurationSec(base64Data: string): number | null {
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

export function buildStylePrompt(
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

export async function runAnalyzeMediaWithGemini(params: {
  mediaBase64: string;
  mimeType: string;
  targetLanguage: string;
  chunkIndex: number;
  chunkStartSec: number;
  chunkDurationSec: number;
  knownSpeakers: Array<{ id?: string; label?: string; profile?: string; voice?: string }>;
}) {
  const {
    mediaBase64,
    mimeType,
    targetLanguage,
    chunkIndex,
    chunkStartSec,
    chunkDurationSec,
    knownSpeakers,
  } = params;

  const knownSpeakerHint =
    knownSpeakers.length > 0
      ? `STRICTLY reuse these exact existing character IDs and LOCKED voices whenever the same character speaks again (DO NOT create new IDs or switch voices for returning characters): ${knownSpeakers
          .map(
            (s) =>
              `${sanitizeString(s?.id, 32)} (${sanitizeString(s?.label, 40)}, ${sanitizeString(
                s?.profile,
                16
              )}, locked voice: ${sanitizeString(s?.voice, 24) || 'fixed'})`
          )
          .join('; ')}.`
      : 'Assign clean sequential IDs like spk-1, spk-2, spk-3, and label them naturally (Speaker 1, Speaker 2, or Animal 1). Keep 1 consistent ID & voice per character across the scene.';

  const mediaType = mimeType.startsWith('video/') ? 'video' : 'audio';

  const promptText = [
    `Analyze this ${chunkDurationSec.toFixed(1)}-second ${mediaType} chunk from a video for automatic multi-character dubbing.`,
    `Timestamps must be relative to the start of THIS chunk (0.0 to ${chunkDurationSec.toFixed(1)} seconds).`,
    `1. Detect every distinct speaker/character and notable non-speech sound event (animal barks, meows, chirps, rain, traffic, wind, cafe chatter, forest birds, ocean waves).`,
    `2. ${knownSpeakerHint}`,
    `3. For each NEW speaker, determine profile strictly as "Male", "Female", "Child", or "Animal" AND pick a suggestedVoice so different characters keep one consistent fixed voice:`,
    `   - Adult male characters: alternate between "Charon" (warm baritone) and "Fenrir" (deeper energetic male).`,
    `   - Adult female characters: use "Kore" (clear warm female) or "Zephyr" (bright lighter voice).`,
    `   - Children/teens: use "Zephyr".`,
    `   - Animals/stylized pets: use "Puck".`,
    `4. Automatically choose recommendedSfxPreset for the scene background ambience strictly from: "none", "rain_city", "ocean_breeze", "wind_open", "forest_birds", "cafe_room", "night_city".`,
    `5. Transcribe spoken dialogue accurately, noting emotion and energy.`,
    `6. Translate every spoken line into natural, idiomatic ${targetLanguage} that preserves tone, humor, and concise syllable length so dubbing fits scene timing cleanly without overlapping.`,
    `7. For animal sounds, set kind="animal_sound", profile="Animal", include originalText like "[Bark]" and a short stylized exclamation in ${targetLanguage} in translatedText.`,
    `8. For ambient music or foley without speech/animal vocalization, set kind="sfx_ambience" with soundLabel and empty translatedText.`,
    `Return only JSON matching the schema. Keep segments chronological and non-overlapping.`,
  ].join('\n');

  const schema = {
    type: 'object',
    properties: {
      sourceLanguage: { type: 'string' },
      recommendedSfxPreset: {
        type: 'string',
        enum: [
          'none',
          'rain_city',
          'ocean_breeze',
          'wind_open',
          'forest_birds',
          'cafe_room',
          'night_city',
        ],
      },
      speakers: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            label: { type: 'string' },
            profile: { type: 'string', enum: ['Male', 'Female', 'Child', 'Animal'] },
            suggestedVoice: {
              type: 'string',
              enum: ['Charon', 'Fenrir', 'Kore', 'Zephyr', 'Puck'],
            },
            confidence: { type: 'number' },
          },
          required: ['id', 'label', 'profile', 'confidence'],
        },
      },
      segments: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            speakerId: { type: 'string' },
            kind: { type: 'string', enum: ['speech', 'animal_sound', 'sfx_ambience'] },
            startSec: { type: 'number' },
            endSec: { type: 'number' },
            originalText: { type: 'string' },
            translatedText: { type: 'string' },
            emotion: { type: 'string' },
            energy: { type: 'string', enum: ['calm', 'moderate', 'energetic'] },
            soundLabel: { type: 'string' },
          },
          required: [
            'speakerId',
            'kind',
            'startSec',
            'endSec',
            'originalText',
            'translatedText',
            'emotion',
            'energy',
          ],
        },
      },
    },
    required: ['sourceLanguage', 'speakers', 'segments'],
  };

  const callAnalyze = (model: string) =>
    ai.interactions.create({
      model,
      input: [
        mediaType === 'video'
          ? { type: 'video', mime_type: mimeType, data: mediaBase64 }
          : { type: 'audio', mime_type: mimeType, data: mediaBase64 },
        { type: 'text', text: promptText },
      ],
      system_instruction:
        'You are an expert automatic multi-character dubbing engine. Detect every speaker, keep a single fixed voice ID per character across chunks, detect matching background ambience, and return tightly timed idiom-aware translations.',
      ...(model === 'gemini-helium' ? { generation_config: { thinking_level: 'low' as const } } : {}),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
      store: false,
    });

  const candidates = ['gemini-3.5-flash-lite', 'gemini-helium'].filter(
    (m) => !isModelInCooldown(m)
  );
  const tryList = candidates.length > 0 ? candidates : ['gemini-3.5-flash-lite', 'gemini-helium'];

  let interaction;
  let lastErr: unknown;
  for (const model of tryList) {
    try {
      interaction = await withRetry(() => callAnalyze(model), 1);
      break;
    } catch (err) {
      lastErr = err;
      markModelCooldown(model, err);
    }
  }
  if (!interaction) throw lastErr;

  const parsed = safeJsonParse<{
    sourceLanguage?: string;
    recommendedSfxPreset?: string;
    speakers?: Array<{
      id: string;
      label: string;
      profile: string;
      suggestedVoice?: string;
      confidence?: number;
    }>;
    segments?: Array<{
      speakerId: string;
      kind: string;
      startSec: number;
      endSec: number;
      originalText: string;
      translatedText: string;
      emotion: string;
      energy: string;
      soundLabel?: string;
    }>;
  }>(interaction.output_text);

  const speakers = (Array.isArray(parsed.speakers) ? parsed.speakers : []).map((s, idx) => {
    const profile = ALLOWED_PROFILES.has(s.profile) ? s.profile : 'Male';
    const suggestedVoice =
      s.suggestedVoice && ALLOWED_VOICES.has(s.suggestedVoice) ? s.suggestedVoice : undefined;
    return {
      id: sanitizeString(s.id, 32) || `spk-${chunkIndex}-${idx + 1}`,
      label: sanitizeString(s.label, 48) || `Character ${idx + 1}`,
      profile,
      suggestedVoice,
      confidence: Number.isFinite(s.confidence)
        ? Math.max(0.1, Math.min(1, Number(s.confidence)))
        : 0.88,
    };
  });

  const segments = (Array.isArray(parsed.segments) ? parsed.segments : [])
    .map((seg, idx) => {
      const relStart = Math.max(0, Math.min(chunkDurationSec, Number(seg.startSec) || 0));
      const relEnd = Math.max(
        relStart + 0.35,
        Math.min(chunkDurationSec, Number(seg.endSec) || relStart + 1.5)
      );
      const kind =
        seg.kind === 'animal_sound' || seg.kind === 'sfx_ambience' ? seg.kind : 'speech';
      const energy =
        seg.energy === 'calm' || seg.energy === 'energetic' ? seg.energy : 'moderate';
      return {
        id: `c${chunkIndex}-s${idx + 1}-${Date.now().toString(36)}`,
        chunkIndex,
        speakerId: sanitizeString(seg.speakerId, 32) || (speakers[0]?.id ?? 'spk-1'),
        kind,
        startSec: Number((chunkStartSec + relStart).toFixed(2)),
        endSec: Number((chunkStartSec + relEnd).toFixed(2)),
        originalText: sanitizeString(seg.originalText, 800),
        translatedText: sanitizeString(seg.translatedText, 800),
        emotion: sanitizeString(seg.emotion, 48) || 'neutral',
        energy,
        soundLabel: sanitizeString(seg.soundLabel, 80) || undefined,
      };
    })
    .sort((a, b) => a.startSec - b.startSec);

  return {
    chunkIndex,
    sourceLanguage: sanitizeString(parsed.sourceLanguage, 48) || 'Auto-detected',
    recommendedSfxPreset: sanitizeString(parsed.recommendedSfxPreset, 32) || 'none',
    speakers,
    segments,
  };
}

export interface DubCacheHooks {
  makeCacheKey?: (parts: { text: string; voice: string; bcp47: string; style: string }) => string;
  readCachedWav?: (cacheKey: string) => string | null;
  writeCachedWav?: (cacheKey: string, wavBuffer: Buffer) => void;
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

export function mountSharedApiRoutes(
  app: Express,
  opts: {
    runtime: 'node-vault' | 'vercel-serverless';
    vaultSupported: boolean;
    cacheHooks?: DubCacheHooks;
  }
): void {
  // CORS + security headers for cross-origin Vercel <-> Node server communication
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type,Authorization,X-File-Name,X-Title,X-Description,X-Category,X-Visibility,X-Aspect-Ratio,X-Target-Language,X-Sfx-Preset,X-Tags,X-Owner-Name,X-Owner-Id,X-Upload-Id,X-Chunk-Index,X-Total-Chunks,X-Total-Bytes,Range'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      runtime: opts.runtime,
      vaultSupported: opts.vaultSupported,
      geminiConfigured: isGeminiConfigured(),
    });
  });

  // Real Username & Password Auth Routes
  app.post('/api/auth/register', express.json({ limit: '64kb' }), (req, res) => {
    const result = registerAccount({
      username: req.body?.username,
      password: req.body?.password,
      displayName: req.body?.displayName,
    });
    if (!result.user || !result.token) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.status(201).json({ user: result.user, token: result.token });
  });

  app.post('/api/auth/login', express.json({ limit: '64kb' }), (req, res) => {
    const result = loginAccount({
      username: req.body?.username,
      password: req.body?.password,
    });
    if (!result.user || !result.token) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.status(200).json({ user: result.user, token: result.token });
  });

  app.get('/api/auth/me', (req, res) => {
    const account = getAccountByToken(extractBearerToken(req));
    if (!account) {
      res.status(401).json({ error: 'Session expired or invalid.' });
      return;
    }
    res.json({ user: account });
  });

  app.post('/api/auth/bookmarks', express.json({ limit: '32kb' }), (req, res) => {
    const videoId = sanitizeString(req.body?.videoId, 128);
    const shouldSave = Boolean(req.body?.saved);
    const out = toggleUserBookmark(extractBearerToken(req), videoId, shouldSave);
    if (!out.ok) {
      res.status(401).json({ error: 'Sign in required to sync bookmarks.' });
      return;
    }
    res.json({ bookmarks: out.bookmarks || [] });
  });

  // Analyze audio/video chunk
  app.post('/api/dub/analyze-chunk', express.json({ limit: '45mb' }), async (req, res) => {
    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const mediaBase64 = typeof req.body?.mediaBase64 === 'string' ? req.body.mediaBase64 : '';
    const mimeType = sanitizeString(req.body?.mimeType, 64).toLowerCase();
    const targetLanguage = sanitizeString(req.body?.targetLanguage, 64) || 'Spanish';
    const chunkIndex = Number.isInteger(req.body?.chunkIndex) ? req.body.chunkIndex : 0;
    const chunkStartSec = Number.isFinite(req.body?.chunkStartSec) ? Number(req.body.chunkStartSec) : 0;
    const chunkDurationSec = Number.isFinite(req.body?.chunkDurationSec)
      ? Number(req.body.chunkDurationSec)
      : 0;
    const knownSpeakers = Array.isArray(req.body?.knownSpeakers)
      ? req.body.knownSpeakers.slice(0, 12)
      : [];

    if (!mediaBase64 || mediaBase64.length < 32) {
      res.status(400).json({ error: 'Missing audio or video chunk payload.' });
      return;
    }
    if (!ALLOWED_MEDIA_MIMES.has(mimeType)) {
      res.status(400).json({ error: `Unsupported media MIME type: ${mimeType || 'unknown'}` });
      return;
    }
    if (chunkDurationSec <= 0 || chunkDurationSec > 180) {
      res.status(400).json({ error: 'Invalid chunk duration.' });
      return;
    }

    try {
      const result = await runAnalyzeMediaWithGemini({
        mediaBase64,
        mimeType,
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

  app.post('/api/dub/translate-segments', express.json({ limit: '4mb' }), async (req, res) => {
    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const targetLanguage = sanitizeString(req.body?.targetLanguage, 64) || 'Spanish';
    const rawSegments = Array.isArray(req.body?.segments) ? req.body.segments.slice(0, 80) : [];
    if (rawSegments.length === 0) {
      res.status(400).json({ error: 'No segments provided to translate.' });
      return;
    }

    const cleanInputs = rawSegments.map((s: Record<string, unknown>) => ({
      id: sanitizeString(s.id, 64),
      kind: sanitizeString(s.kind, 24) || 'speech',
      profile: sanitizeString(s.profile, 16) || 'Male',
      emotion: sanitizeString(s.emotion, 48) || 'neutral',
      durationSec: Number.isFinite(s.durationSec) ? Number(s.durationSec) : 3,
      originalText: sanitizeString(s.originalText, 800),
    }));

    const schema = {
      type: 'object',
      properties: {
        translations: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              translatedText: { type: 'string' },
            },
            required: ['id', 'translatedText'],
          },
        },
      },
      required: ['translations'],
    };

    const callTranslate = (model: string) =>
      ai.interactions.create({
        model,
        input: JSON.stringify({
          targetLanguage,
          instructions:
            'Translate each item into natural, idiomatic targetLanguage preserving tone, emotion, humor, and concise syllable length so spoken dubbing matches durationSec. For animal_sound items, return a playful short stylized pet-character exclamation matching the mood. For sfx_ambience items, return an empty string.',
          items: cleanInputs,
        }),
        system_instruction:
          'You are a senior film dubbing translator. Return natural spoken dialogue adapted for lip-sync brevity.',
        ...(model === 'gemini-helium' ? { generation_config: { thinking_level: 'low' as const } } : {}),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
        store: false,
      });

    try {
      const candidates = ['gemini-3.5-flash-lite', 'gemini-helium'].filter(
        (m) => !isModelInCooldown(m)
      );
      const tryList = candidates.length > 0 ? candidates : ['gemini-3.5-flash-lite', 'gemini-helium'];

      let interaction;
      let lastErr: unknown;
      for (const model of tryList) {
        try {
          interaction = await withRetry(() => callTranslate(model), 1);
          break;
        } catch (err) {
          lastErr = err;
          markModelCooldown(model, err);
        }
      }
      if (!interaction) throw lastErr;

      const parsed = safeJsonParse<{
        translations?: Array<{ id: string; translatedText: string }>;
      }>(interaction.output_text);
      res.json({
        targetLanguage,
        translations: Array.isArray(parsed.translations) ? parsed.translations : [],
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/hio2/translate-multi', express.json({ limit: '4mb' }), async (req, res) => {
    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const rawLangs = Array.isArray(req.body?.targetLanguages)
      ? req.body.targetLanguages.slice(0, 14)
      : [];
    const rawSegments = Array.isArray(req.body?.segments) ? req.body.segments.slice(0, 60) : [];
    if (rawLangs.length === 0 || rawSegments.length === 0) {
      res.status(400).json({ error: 'targetLanguages and segments are required.' });
      return;
    }

    const langs = rawLangs
      .map((l: Record<string, unknown>) => ({
        code: sanitizeString(l.code, 16),
        name: sanitizeString(l.name, 48),
      }))
      .filter((l: { code: string; name: string }) => l.code && l.name);

    const cleanInputs = rawSegments.map((s: Record<string, unknown>) => ({
      id: sanitizeString(s.id, 64),
      kind: sanitizeString(s.kind, 24) || 'speech',
      emotion: sanitizeString(s.emotion, 48) || 'neutral',
      durationSec: Number.isFinite(s.durationSec) ? Number(s.durationSec) : 3,
      originalText: sanitizeString(s.originalText, 600),
    }));

    const schema = {
      type: 'object',
      properties: {
        byLanguage: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              translations: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    translatedText: { type: 'string' },
                  },
                  required: ['id', 'translatedText'],
                },
              },
            },
            required: ['code', 'translations'],
          },
        },
      },
      required: ['byLanguage'],
    };

    const callMulti = (model: string) =>
      ai.interactions.create({
        model,
        input: JSON.stringify({
          engine: 'Hio-2 Multi-Lang Agent',
          targetLanguages: langs,
          instructions:
            'For every language in targetLanguages, translate every speech/animal_sound item in items into concise, idiomatic spoken dialogue matching emotion and durationSec so TTS lip-sync fits cleanly. For sfx_ambience items return empty string.',
          items: cleanInputs,
        }),
        system_instruction:
          'You are the Hio-2 Multi-Language Dubbing Agent. Return accurate, natural spoken translations across all requested languages cleanly in JSON.',
        ...(model === 'gemini-helium' ? { generation_config: { thinking_level: 'low' as const } } : {}),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
        store: false,
      });

    try {
      const candidates = ['gemini-3.5-flash-lite', 'gemini-helium'].filter(
        (m) => !isModelInCooldown(m)
      );
      const tryList = candidates.length > 0 ? candidates : ['gemini-3.5-flash-lite', 'gemini-helium'];

      let interaction;
      let lastErr: unknown;
      for (const model of tryList) {
        try {
          interaction = await withRetry(() => callMulti(model), 1);
          break;
        } catch (err) {
          lastErr = err;
          markModelCooldown(model, err);
        }
      }
      if (!interaction) throw lastErr;

      const parsed = safeJsonParse<{
        byLanguage?: Array<{
          code: string;
          translations: Array<{ id: string; translatedText: string }>;
        }>;
      }>(interaction.output_text);

      res.json({
        engine: 'Hio-2',
        byLanguage: Array.isArray(parsed.byLanguage) ? parsed.byLanguage : [],
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/dub/synthesize-segment', express.json({ limit: '1mb' }), async (req, res) => {
    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const text = sanitizeString(req.body?.text, 1000);
    const profileRaw = sanitizeString(req.body?.profile, 16);
    const profile = ALLOWED_PROFILES.has(profileRaw) ? profileRaw : 'Male';
    const customVoice = sanitizeString(req.body?.voice, 32);
    const voice = ALLOWED_VOICES.has(customVoice) ? customVoice : DEFAULT_VOICES[profile];
    const bcp47 = sanitizeString(req.body?.bcp47, 16) || 'es-ES';
    const emotion = sanitizeString(req.body?.emotion, 48) || 'natural';
    const energy = sanitizeString(req.body?.energy, 24) || 'moderate';
    const customStyle = sanitizeString(req.body?.customStyle, 220);
    const kind = sanitizeString(req.body?.kind, 24) || 'speech';
    const animalDubMode = sanitizeString(req.body?.animalDubMode, 24) || 'preserve_sounds';

    if (!text) {
      res.status(400).json({ error: 'Cannot synthesize empty text.' });
      return;
    }

    const style = buildStylePrompt(profile, emotion, energy, customStyle, animalDubMode, kind);
    const cacheKey = opts.cacheHooks?.makeCacheKey
      ? opts.cacheHooks.makeCacheKey({ text, voice, bcp47, style })
      : crypto
          .createHash('sha256')
          .update(`${voice}|${bcp47}|${style}|${text.trim()}`)
          .digest('hex')
          .slice(0, 32);

    const cachedBase64 = opts.cacheHooks?.readCachedWav?.(cacheKey);
    if (cachedBase64) {
      res.json({
        audioBase64: cachedBase64,
        audioCacheKey: cacheKey,
        mimeType: 'audio/wav',
        voice,
        profile,
        model: 'cached-dub',
        durationSec: estimateWavDurationSec(cachedBase64),
      });
      return;
    }

    const callTtsModel = (modelName: string) =>
      audioAi.interactions.create({
        model: modelName,
        input: [
          {
            type: 'text',
            text,
            annotations: [
              {
                type: 'speech_metadata',
                style,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: bcp47,
              voice,
            },
          ],
        },
        store: false,
      });

    try {
      let audioBase64 = '';
      let mimeType = 'audio/wav';
      let durationSec: number | null = null;
      let usedModel = '';
      let lastErr: unknown;

      for (const ttsModel of ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']) {
        if (isModelInCooldown(ttsModel)) continue;
        try {
          const interaction = await callTtsModel(ttsModel);
          if (interaction.output_audio?.data) {
            audioBase64 = interaction.output_audio.data;
            mimeType = interaction.output_audio.mime_type || 'audio/wav';
            durationSec = estimateWavDurationSec(audioBase64);
            usedModel = ttsModel;
            break;
          }
        } catch (err) {
          lastErr = err;
          markModelCooldown(ttsModel, err);
        }
      }

      if (!audioBase64 && !isModelInCooldown('gemini-4-live')) {
        try {
          const liveResult = await synthesizeViaLiveApi({
            text,
            voice,
            bcp47,
            style,
          });
          audioBase64 = liveResult.wavBuffer.toString('base64');
          mimeType = 'audio/wav';
          durationSec = liveResult.durationSec;
          usedModel = 'gemini-4-live';
        } catch (liveErr) {
          lastErr = liveErr;
          markModelCooldown('gemini-4-live', liveErr, 2);
        }
      }

      if (!audioBase64) {
        throw lastErr || new Error('All speech synthesizers reached temporary rate limits.');
      }

      opts.cacheHooks?.writeCachedWav?.(cacheKey, Buffer.from(audioBase64, 'base64'));
      res.json({
        audioBase64,
        audioCacheKey: cacheKey,
        mimeType,
        voice,
        profile,
        model: usedModel,
        durationSec,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
}
