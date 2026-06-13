import type { FieldDescriptor, FieldMapping, ResumeData } from '@/core/types';
import { partitionFields, bestOption } from './heuristics';
import { sendToBackground } from '@/lib/messaging';
import type { MapFieldsResponse } from '@/core/types';

/** Below this confidence we surface the field to the user instead of typing it. */
export const CONFIDENCE_THRESHOLD = 0.45;

/** Hard cap on the AI mapping call so a slow/overloaded model never freezes a step. */
const AI_TIMEOUT_MS = 12_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('AI mapping timed out')), ms)),
  ]);
}

/**
 * Full mapping pass: heuristics first (free), then a single batched AI call for
 * whatever is left. Returns one mapping per input field (resolved + ai),
 * leaving truly-unanswerable fields out so the Filler can skip them.
 */
export async function mapFields(
  fields: FieldDescriptor[],
  resume: ResumeData
): Promise<FieldMapping[]> {
  const { resolved, unresolved } = partitionFields(fields, resume);
  if (unresolved.length === 0) return resolved;

  let aiMappings: FieldMapping[] = [];
  try {
    const res = await withTimeout(
      sendToBackground<MapFieldsResponse>({
        type: 'MAP_FIELDS',
        resume,
        fields: unresolved,
      }),
      AI_TIMEOUT_MS
    );
    if (res.mappings) {
      aiMappings = res.mappings
        .map((m) => reconcile(m, unresolved))
        .filter((m): m is FieldMapping => m !== null);
    }
  } catch (err) {
    console.warn('[mapper] AI fallback failed; continuing with heuristics only', err);
  }

  return [...resolved, ...aiMappings];
}

/**
 * Validate one AI mapping against its field: for option fields, snap the value to
 * a real option (or drop it). Tag the source as 'ai'.
 */
function reconcile(
  raw: { fieldId: string; value: string; confidence: number; reasoning?: string },
  fields: FieldDescriptor[]
): FieldMapping | null {
  const field = fields.find((f) => f.fieldId === raw.fieldId);
  if (!field) return null;

  let value = raw.value ?? '';
  if (field.options && field.options.length > 0 && value) {
    const snapped = bestOption(value, field.options);
    if (!snapped) return { ...raw, value: '', source: 'ai', confidence: Math.min(raw.confidence, 0.3) };
    value = snapped;
  }
  return {
    fieldId: raw.fieldId,
    value,
    confidence: raw.confidence,
    source: 'ai',
    reasoning: raw.reasoning,
  };
}
