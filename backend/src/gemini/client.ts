import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';
import type { ResponseSchema } from '@google/generative-ai';
import { config } from '../config.js';

const genAI = new GoogleGenerativeAI(config.geminiApiKey);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Retryable = transient server-side conditions we should back off and retry,
 * NOT permanent errors (bad key, bad request, unknown model).
 *   429 → rate limit / quota   503 → overloaded   500 → internal blip
 */
function isRetryable(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return (
    /\b(429|500|503)\b/.test(msg) ||
    /quota|rate limit|too many requests|overloaded|high demand|unavailable|internal error/i.test(msg)
  );
}

/** Pull Google's suggested retryDelay (e.g. "55s") out of the error, capped. */
function retryDelayMs(err: unknown, fallbackMs: number): number {
  const msg = String((err as Error)?.message ?? err);
  const m = msg.match(/retry in ([\d.]+)s|"retryDelay":"(\d+)s"/i);
  const secs = m ? Number(m[1] ?? m[2]) : NaN;
  if (!Number.isFinite(secs)) return fallbackMs;
  return Math.min(secs * 1000, 2500); // keep total latency low; client caps at 12s
}

/**
 * If Google's suggested retry delay is long, the quota window is exhausted
 * (e.g. the free-tier per-day limit). Retrying just makes the user wait — give up
 * immediately so the extension falls back to its local heuristics fast.
 */
function quotaExhausted(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  const m = msg.match(/retry in ([\d.]+)s|"retryDelay":"(\d+)s"/i);
  const secs = m ? Number(m[1] ?? m[2]) : 0;
  return /perday|per day/i.test(msg) || secs > 5;
}

async function callOnce<T>(modelName: string, prompt: string, schema: ResponseSchema): Promise<T> {
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: 0.1,
    },
  });
  const result = await model.generateContent(prompt);
  const text = result.response.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Gemini returned non-JSON output: ${text.slice(0, 500)}`);
  }
}

/**
 * Run a prompt against Gemini and return parsed JSON validated against `schema`.
 * Resilient: on a 429 it retries the same model with backoff (honoring Google's
 * retryDelay), then falls back to `config.fallbackModel` if the primary is out of
 * quota. Uses structured-output mode so the model can't return malformed JSON.
 */
export async function generateJson<T>(
  modelName: string,
  prompt: string,
  schema: ResponseSchema
): Promise<T> {
  const models = [modelName, config.fallbackModel].filter(
    (m, i, a): m is string => Boolean(m) && a.indexOf(m) === i
  );

  let lastErr: unknown;
  for (const model of models) {
    // One retry per model, then fall straight through to the fallback model so
    // total latency stays bounded (the extension caps the whole call at ~12s).
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await callOnce<T>(model, prompt, schema);
      } catch (err) {
        lastErr = err;
        if (!isRetryable(err)) throw err; // permanent errors fail fast
        if (quotaExhausted(err)) {
          // Daily/long quota window — don't wait, don't try the fallback model
          // (it shares the same free-tier quota). Fail now → heuristics take over.
          console.warn(`[gemini] quota exhausted on ${model}; giving up fast (heuristics will fill)`);
          throw err;
        }
        if (attempt === 0) {
          const wait = retryDelayMs(err, 800);
          console.warn(`[gemini] transient error on ${model}; retrying in ${wait}ms`);
          await sleep(wait);
        } else {
          console.warn(`[gemini] ${model} still failing; trying next model if any`);
        }
      }
    }
  }
  throw lastErr;
}

export { SchemaType };
