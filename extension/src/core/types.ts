/* ────────────────────────────── Resume model ────────────────────────────── */

export interface ResumeLocation {
  city?: string;
  state?: string;
  country?: string;
  postalCode?: string;
}

export interface ResumeExperience {
  title: string;
  company: string;
  location?: string;
  startDate?: string;
  endDate?: string;
  current?: boolean;
  description?: string;
}

export interface ResumeEducation {
  school: string;
  degree?: string;
  field?: string;
  startDate?: string;
  endDate?: string;
  gpa?: string;
}

export interface ResumeCertification {
  name: string;
  issuer?: string;
  date?: string;
}

export interface ResumeLinks {
  linkedin?: string;
  github?: string;
  portfolio?: string;
}

export interface ResumeData {
  name: string;
  firstName?: string;
  lastName?: string;
  email: string;
  phone?: string;
  location?: ResumeLocation;
  links?: ResumeLinks;
  summary?: string;
  /** Likely gender inferred from the first name (AI, parse-time). "" when unsure.
   *  Used ONLY to pre-fill a voluntary self-ID dropdown; the user verifies it. */
  gender?: string;
  skills: string[];
  experience: ResumeExperience[];
  education: ResumeEducation[];
  certifications?: ResumeCertification[];
}

/* ────────────────────────── Form field model ────────────────────────── */

export type FieldType =
  | 'text'
  | 'email'
  | 'tel'
  | 'textarea'
  | 'select'
  | 'date'
  | 'radio'
  | 'checkbox'
  | 'file'
  | 'unknown';

/** A form field discovered in the page, described in a DOM-agnostic way. */
export interface FieldDescriptor {
  /** Stable id we assign (usually the data-automation-id or a generated key). */
  fieldId: string;
  label: string;
  type: FieldType;
  required: boolean;
  /** For select / radio / checkbox groups. */
  options?: string[];
  /** Current value in the page, if any (used to avoid overwriting). */
  currentValue?: string;
  /** Free-text hint near the field (placeholder, helper text). */
  hint?: string;
  /** Nearest section heading (e.g. "Work Experience", "Education") for context. */
  section?: string;
  /** Which repeated block this field belongs to (0-based): role #0, role #1, … */
  blockIndex?: number;
}

export interface FieldMapping {
  fieldId: string;
  value: string;
  confidence: number; // 0..1
  source: 'heuristic' | 'ai';
  reasoning?: string;
}

/** Result of attempting to fill one field, surfaced on the review screen. */
export interface FillResult {
  fieldId: string;
  label: string;
  value: string;
  status: 'filled' | 'skipped-prefilled' | 'low-confidence' | 'failed';
  confidence: number;
  source: 'heuristic' | 'ai';
  message?: string;
}

export type WorkdayStep =
  | 'login'
  | 'my-information'
  | 'my-experience'
  | 'application-questions'
  | 'voluntary-disclosures'
  | 'review'
  | 'unknown';

/* ──────────────────────────── Messaging ──────────────────────────── */

export type Message =
  // popup → service worker
  | { type: 'PARSE_RESUME'; text: string }
  | { type: 'MAP_FIELDS'; resume: ResumeData; fields: FieldDescriptor[] }
  // popup → content script (via SW relay)
  | { type: 'START_AUTOFILL'; resume: ResumeData; autoAdvance: boolean }
  | { type: 'STOP_AUTOFILL' }
  | { type: 'CONFIRM_SUBMIT' }
  | { type: 'GET_STATE' }
  // content script → popup
  | { type: 'STEP_CHANGED'; step: WorkdayStep }
  | { type: 'FILL_PROGRESS'; results: FillResult[]; step: WorkdayStep }
  | { type: 'STEP_PAUSED'; step: WorkdayStep; pending: number }
  | { type: 'AUTOFILL_DONE'; atReview: boolean };

export interface ParseResumeResponse {
  resume?: ResumeData;
  error?: string;
}

export interface MapFieldsResponse {
  mappings?: FieldMapping[];
  error?: string;
}

export const BACKEND_URL = 'http://localhost:8787';
