import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { parseResumeRouter } from './routes/parseResume.js';
import { mapFieldsRouter } from './routes/mapFields.js';

const app = express();

// Allow the extension (chrome-extension://… origins) and Playwright to call us.
app.use(cors());
app.use(express.json({ limit: '2mb' }));

app.get('/health', (_req, res) => res.json({ ok: true }));
app.use(parseResumeRouter);
app.use(mapFieldsRouter);

app.listen(config.port, () => {
  console.log(`[backend] AI proxy listening on http://localhost:${config.port}`);
  console.log(`[backend] parse model: ${config.parseModel} | map model: ${config.mapModel}`);
});
