import { Router } from 'express';
import { generateJson } from '../gemini/client.js';
import { MAPPING_SCHEMA, buildMapPrompt } from '../gemini/prompts.js';
import { config } from '../config.js';

export const mapFieldsRouter = Router();

/**
 * POST /map-fields
 * body: { resume: ResumeData, fields: FieldDescriptor[] }
 * returns: { mappings: { fieldId, value, confidence, reasoning? }[] }
 *
 * Only fields the extension's local heuristics could NOT resolve are sent here,
 * keeping AI calls (and cost) to a minimum.
 */
mapFieldsRouter.post('/map-fields', async (req, res) => {
  const { resume, fields } = req.body ?? {};
  if (!resume || !Array.isArray(fields) || fields.length === 0) {
    return res.status(400).json({ error: 'Body must include "resume" and a non-empty "fields" array.' });
  }

  try {
    const result = await generateJson<{ mappings: unknown[] }>(
      config.mapModel,
      buildMapPrompt(resume, fields),
      MAPPING_SCHEMA
    );
    res.json(result);
  } catch (err) {
    console.error('[map-fields]', err);
    res.status(502).json({ error: (err as Error).message });
  }
});
