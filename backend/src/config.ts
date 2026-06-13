import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name];
  if (!value || value === 'your_gemini_api_key_here') {
    throw new Error(
      `Missing required env var ${name}. Copy backend/.env.example to backend/.env and fill it in.`
    );
  }
  return value;
}

export const config = {
  geminiApiKey: required('GEMINI_API_KEY'),
  parseModel: process.env.GEMINI_PARSE_MODEL ?? 'gemini-2.5-flash',
  mapModel: process.env.GEMINI_MAP_MODEL ?? 'gemini-2.5-flash-lite',
  // Tried automatically when the primary model is overloaded / out of quota.
  fallbackModel: process.env.GEMINI_FALLBACK_MODEL ?? 'gemini-2.5-flash-lite',
  port: Number(process.env.PORT ?? 8787),
};
