import { Router } from 'express';
import { generateJson } from '../gemini/client.js';
import { RESUME_SCHEMA, buildParsePrompt } from '../gemini/prompts.js';
import { config } from '../config.js';

export const parseResumeRouter = Router();

/**
 * POST /parse-resume
 * body: { text: string }  — raw text already extracted from the PDF/DOCX in the extension
 * returns: ResumeData JSON
 */
parseResumeRouter.post('/parse-resume', async (req, res) => {
  const text: unknown = req.body?.text;
  if (typeof text !== 'string' || text.trim().length < 30) {
    return res.status(400).json({ error: 'Body must include a non-trivial "text" string.' });
  }

  try {
    const resume = await generateJson(
      config.parseModel,
      buildParsePrompt(text.slice(0, 30_000)),
      RESUME_SCHEMA
    );
    res.json({ resume });
  } catch (err) {
    console.error('[parse-resume]', err);
    res.status(502).json({ error: (err as Error).message });
  }
});
