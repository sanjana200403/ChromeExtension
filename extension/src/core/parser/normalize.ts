import type { ResumeData } from '@/core/types';

/**
 * Post-process the AI's resume JSON: fill obvious gaps and clean values so the
 * mapper has consistent data to work with. This is the "normalize inconsistent
 * formats / infer implicit info" layer running locally (cheap, deterministic).
 */
export function normalizeResume(resume: ResumeData): ResumeData {
  const r: ResumeData = { ...resume };

  // Split name into first/last if the model didn't.
  if ((!r.firstName || !r.lastName) && r.name) {
    const parts = r.name.trim().split(/\s+/);
    r.firstName = r.firstName || parts[0];
    r.lastName = r.lastName || (parts.length > 1 ? parts[parts.length - 1] : '');
  }

  // Clean skills: trim, drop empties, dedupe case-insensitively.
  if (Array.isArray(r.skills)) {
    const seen = new Set<string>();
    r.skills = r.skills
      .map((s) => s.trim())
      .filter((s) => {
        const key = s.toLowerCase();
        if (!s || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  // Normalize phone to a digit-forward format while keeping a leading +.
  if (r.phone) {
    const digits = r.phone.replace(/[^\d+]/g, '');
    r.phone = digits || r.phone;
  }

  // Derive a location from the most recent experience if absent.
  if (!r.location?.city && r.experience?.[0]?.location) {
    const [city, state] = r.experience[0].location.split(',').map((s) => s.trim());
    r.location = { ...r.location, city, state };
  }

  // Flag the latest experience as current if its end date looks open-ended.
  for (const exp of r.experience ?? []) {
    if (exp.endDate && /present|current|now/i.test(exp.endDate)) {
      exp.current = true;
    }
  }

  return r;
}
