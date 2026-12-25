import { GoogleGenAI, Modality } from '@google/genai';

const apiKey = process.env.GEMINI_API_KEY;

// Shared client for multimodal diarization, transcription & translation.
export const ai = new GoogleGenAI({
  apiKey,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for Gemini TTS & audio transcription models.
export const audioAi = new GoogleGenAI({
  apiKey,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1alpha client for Gemini Live real-time native audio synthesis.
export const liveAi = new GoogleGenAI({
  apiKey,
  apiVersion: 'v1alpha',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const modelCooldowns = new Map<string, number>();

export function isModelInCooldown(model: string): boolean {
  const until = modelCooldowns.get(model);
  return typeof until === 'number' && Date.now() < until;
}

export function markModelCooldown(model: string, err: unknown, minutes = 10): void {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  if (msg.includes('429') || msg.includes('quota') || msg.includes('resource_exhausted')) {
    modelCooldowns.set(model, Date.now() + minutes * 60 * 1000);
  }
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

export function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown server error');
  const lower = raw.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || lower.includes('401')) {
    return {
      status: 400,
      message: 'Gemini API key appears invalid. Please verify it in Settings > Secrets.',
    };
  }
  if (lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message: 'Permission denied by Gemini API. Check your key permissions in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message: 'Gemini API rate limit or quota reached. Wait a moment and retry, or check your billing tier in Settings > Secrets.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      message: 'Requested Gemini model endpoint was not found. Please retry shortly.',
    };
  }
  return {
    status: 500,
    message: raw.length > 260 ? `${raw.slice(0, 260)}…` : raw,
  };
}

export async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const retryable =
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('unavailable') ||
        msg.includes('overloaded') ||
        msg.includes('econnreset') ||
        msg.includes('timeout');
      if (!retryable || attempt === retries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 650 * (attempt + 1)));
    }
  }
  throw lastErr;
}

function wrapPcmToWav(pcm: Buffer, sampleRate = 24000, channels = 1, bits = 16): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * (bits / 8);
  const blockAlign = channels * (bits / 8);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bits, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/**
 * Generates real expressive dubbed voice audio via Gemini Live Audio API (gemini-4-live)
 * and wraps the returned 24kHz mono PCM stream into a standard WAV buffer.
 */
export async function synthesizeViaLiveApi(opts: {
  text: string;
  voice: string;
  bcp47: string;
  style: string;
}): Promise<{ wavBuffer: Buffer; durationSec: number }> {
  const chunks: Buffer[] = [];
  let finished = false;
  let liveError: Error | null = null;

  const session = await liveAi.live.connect({
    model: 'gemini-4-live',
    config: {
      responseModalities: [Modality.AUDIO],
      systemInstruction:
        'You are a professional voice-over dubbing actor. Speak ONLY the exact text provided by the user in the requested voice style and language. Never add greetings, commentary, or extra words.',
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: opts.voice,
          },
        },
      },
    },
    callbacks: {
      onmessage(msg) {
        const parts = msg.serverContent?.modelTurn?.parts || [];
        for (const p of parts) {
          if (p.inlineData?.data) {
            chunks.push(Buffer.from(p.inlineData.data, 'base64'));
          }
        }
        if (msg.serverContent?.turnComplete || msg.serverContent?.interrupted) {
          finished = true;
        }
      },
      onerror(err) {
        liveError = err instanceof Error ? err : new Error(String(err));
        finished = true;
      },
      onclose() {
        finished = true;
      },
    },
  });

  try {
    await session.sendClientContent({
      turns: [
        {
          role: 'user',
          parts: [
            {
              text: `Read aloud ONLY this exact line (${opts.bcp47}; style: ${opts.style}):\n${opts.text}`,
            },
          ],
        },
      ],
      turnComplete: true,
    });

    const deadline = Date.now() + 14_000;
    while (!finished && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 80));
    }
  } finally {
    try {
      session.close();
    } catch {
      // ignore close errors
    }
  }

  if (liveError) throw liveError;
  const pcm = Buffer.concat(chunks);
  if (pcm.length < 200) {
    throw new Error('Live audio synthesizer returned empty audio.');
  }
  const wavBuffer = wrapPcmToWav(pcm, 24000, 1, 16);
  const durationSec = Number((pcm.length / (24000 * 2)).toFixed(3));
  return { wavBuffer, durationSec };
}
