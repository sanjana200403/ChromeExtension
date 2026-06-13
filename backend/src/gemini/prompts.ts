import { SchemaType } from './client.js';
import type { ResponseSchema } from '@google/generative-ai';

/* ──────────────────────────── Resume parsing ──────────────────────────── */

export const RESUME_SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    name: { type: SchemaType.STRING },
    firstName: { type: SchemaType.STRING },
    lastName: { type: SchemaType.STRING },
    email: { type: SchemaType.STRING },
    phone: { type: SchemaType.STRING },
    location: {
      type: SchemaType.OBJECT,
      properties: {
        city: { type: SchemaType.STRING },
        state: { type: SchemaType.STRING },
        country: { type: SchemaType.STRING },
        postalCode: { type: SchemaType.STRING },
      },
    },
    links: {
      type: SchemaType.OBJECT,
      properties: {
        linkedin: { type: SchemaType.STRING },
        github: { type: SchemaType.STRING },
        portfolio: { type: SchemaType.STRING },
      },
    },
    summary: { type: SchemaType.STRING },
    gender: {
      type: SchemaType.STRING,
      description: 'Likely gender ("Male"/"Female") inferred from the first name ONLY if clearly indicative; otherwise "".',
    },
    skills: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    experience: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          title: { type: SchemaType.STRING },
          company: { type: SchemaType.STRING },
          location: { type: SchemaType.STRING },
          startDate: { type: SchemaType.STRING, description: 'ISO YYYY-MM if known' },
          endDate: { type: SchemaType.STRING, description: 'ISO YYYY-MM or "Present"' },
          current: { type: SchemaType.BOOLEAN },
          description: { type: SchemaType.STRING },
        },
        required: ['title', 'company'],
      },
    },
    education: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          school: { type: SchemaType.STRING },
          degree: { type: SchemaType.STRING },
          field: { type: SchemaType.STRING },
          startDate: { type: SchemaType.STRING },
          endDate: { type: SchemaType.STRING },
          gpa: { type: SchemaType.STRING },
        },
        required: ['school'],
      },
    },
    certifications: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          name: { type: SchemaType.STRING },
          issuer: { type: SchemaType.STRING },
          date: { type: SchemaType.STRING },
        },
        required: ['name'],
      },
    },
  },
  required: ['name', 'email', 'skills', 'experience', 'education'],
};

export function buildParsePrompt(resumeText: string): string {
  return `You are an expert resume parser. Convert the raw resume text below into structured JSON.

Rules:
- Extract exactly what is present. Do NOT invent facts.
- For missing-but-inferable fields, infer conservatively:
  - Split "name" into firstName/lastName.
  - Derive "location" from the most recent job or contact header.
  - For location.postalCode: if not present in the resume, infer a representative postal/PIN code for the city (e.g. Jaipur → "302001"). Leave "" only if the city is unknown.
  - For each education entry's "field" (field of study / major): if not explicitly stated, infer it from the degree, courses, and the candidate's skills (e.g. a B.Tech/B.E. with software, programming, or web-development skills → "Computer Science"). Use a common, dropdown-friendly name. Leave "" only when there is no signal at all.
  - Mark the most recent job with current=true if its end date says "Present"/"Current".
- Normalize dates to ISO "YYYY-MM" where a month is known, else "YYYY".
- Normalize phone numbers to "+<country><number>" digits when a country is clear, else keep as written.
- "gender": infer "Male" or "Female" from the first name ONLY when the name is a clear, common indicator (e.g. "Sanjana" → Female, "Rahul" → Male). For unisex, ambiguous, or initials-only names, return "". This is a best-effort pre-fill the user will verify; never guess when unsure.
- Deduplicate and clean the skills list (no duplicates, trim whitespace).
- Leave a field empty ("" or []) when truly absent rather than guessing.

RAW RESUME TEXT:
"""
${resumeText}
"""`;
}

/* ──────────────────────────── Field mapping ──────────────────────────── */

export const MAPPING_SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    mappings: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          fieldId: {
            type: SchemaType.STRING,
            description: 'Echo back the field id you were given',
          },
          value: {
            type: SchemaType.STRING,
            description: 'Best-fit value to enter. For dropdowns/radios, MUST be one of the provided options verbatim.',
          },
          confidence: {
            type: SchemaType.NUMBER,
            description: '0.0 to 1.0 — how sure you are this is correct',
          },
          reasoning: { type: SchemaType.STRING },
        },
        required: ['fieldId', 'value', 'confidence'],
      },
    },
  },
  required: ['mappings'],
};

export function buildMapPrompt(resumeJson: unknown, fields: unknown): string {
  return `You are filling a job-application form. You are given the applicant's resume as JSON and a list of form fields that simple keyword matching could not resolve.

For EACH field, choose the best value to enter using the resume data and reasonable professional judgement.

Rules:
- If the field has "options" (dropdown / radio / checkbox), the value MUST be EXACTLY one of those options, copied verbatim. If none fit, return value="" and confidence below 0.4.
- For free-text questions (e.g. "Why do you want to work here?", "Describe your experience with X"), write a concise, truthful answer grounded ONLY in the resume. 2-4 sentences max.
- NEVER tick an optional checkbox that merely REVEALS more fields (e.g. "I have a preferred name", "I have a local name", "Add a middle name"). Ticking it creates extra required fields the applicant must fill. For such checkboxes return value="" with confidence 0.9.
- For work-authorization / visa-sponsorship eligibility questions, choose the MOST LIKELY answer for a candidate actively applying, so it can be pre-filled for the user to verify:
  - "Are you legally authorized to work…" → "Yes"
  - "Will you require employer/visa sponsorship or support…" → "No"
  - Use confidence ~0.6 and note in reasoning that the applicant must confirm this.
- BUT leave blank (value="", confidence below 0.3) for protected/sensitive self-identification: criminal history, disability status, veteran status, race/ethnicity, gender. A human must answer those.
- Never fabricate credentials, dates, or employers.
- "confidence" reflects how certain you are: 0.9+ for direct facts, 0.5-0.8 for reasonable inference, <0.4 when guessing.

RESUME JSON:
${JSON.stringify(resumeJson, null, 2)}

FIELDS TO MAP:
${JSON.stringify(fields, null, 2)}`;
}
