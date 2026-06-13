import type { FieldDescriptor, FieldMapping, ResumeData } from '@/core/types';

/**
 * Split a phone number into a country dial code and the national number, so the
 * Country Phone Code dropdown and the Phone Number field each get the right part.
 * Heuristic: the last 10 digits are the national number; the rest is the code.
 */
function splitPhone(phone?: string): { code: string; national: string } {
  if (!phone) return { code: '', national: '' };
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.length <= 10) return { code: '', national: digits };
  return { code: '+' + digits.slice(0, -10), national: digits.slice(-10) };
}

/** Approximate total years of professional experience from the resume's roles. */
function yearsOfExperience(r: ResumeData): number {
  const starts = (r.experience ?? [])
    .map((e) => e.startDate)
    .filter(Boolean)
    .map((d) => new Date(d as string).getTime())
    .filter((t) => !Number.isNaN(t));
  if (!starts.length) return Math.max(0, (r.experience?.length ?? 0)); // fallback: one yr per role
  const earliest = Math.min(...starts);
  return Math.max(0, (Date.now() - earliest) / (365.25 * 24 * 3600 * 1000));
}

/**
 * A rough desired-salary estimate (INR, the candidate's locale) that scales with
 * experience. This is a sensible placeholder for a required field — the user is
 * expected to adjust it at the Review step.
 */
function estimateSalary(years: number): number {
  const base = 600000; // ~entry level
  const perYear = 350000;
  const est = base + Math.round(years) * perYear;
  return Math.round(est / 50000) * 50000; // round to a tidy figure
}

/** Representative postal/PIN code for a city, when the resume doesn't include one. */
function postalForCity(city?: string): string | undefined {
  if (!city) return undefined;
  const c = city.toLowerCase().trim();
  const map: Record<string, string> = {
    jaipur: '302001',
    delhi: '110001',
    'new delhi': '110001',
    noida: '201301',
    gurgaon: '122001',
    gurugram: '122001',
    mumbai: '400001',
    pune: '411001',
    bangalore: '560001',
    bengaluru: '560001',
    hyderabad: '500001',
    chennai: '600001',
    kolkata: '700001',
    ahmedabad: '380001',
    chandigarh: '160001',
    lucknow: '226001',
    indore: '452001',
  };
  return map[c];
}

/**
 * Map a resume degree (e.g. "B.Tech", "BSc") to a preference list of common dropdown
 * labels (e.g. "Bachelors Degree"). The filler tries each option in order against
 * the dropdown. Defaults to a bachelor's level when the degree is unknown.
 */
function degreePref(degree?: string): string {
  const d = (degree ?? '').toLowerCase();
  const self = degree ? `|${degree}` : '';
  if (/ph\.?d|doctor/.test(d)) return `Doctorate|PhD|Doctoral degree|Masters Degree${self}`;
  if (/m\.?tech|m\.?e\b|m\.?sc|m\.?c\.?a|m\.?b\.?a|master|\bm\.?s\b|post.?grad|\bpg\b/.test(d))
    return `Masters Degree|Master's Degree|Master|Post Graduate|Postgraduate${self}`;
  if (/b\.?tech|b\.?e\b|b\.?sc|b\.?c\.?a|b\.?a\b|b\.?com|bachelor|under.?grad|\bb\.?s\b|graduate/.test(d))
    return `Bachelors Degree|Bachelor's Degree|Bachelor|Undergraduate|Graduate${self}`;
  if (/diploma|polytechnic/.test(d)) return `Diploma${self}`;
  if (/12|intermediate|higher secondary|\bhsc\b|senior secondary|10\+2/.test(d))
    return `12th Pass|Higher Secondary|Intermediate${self}`;
  if (/10th|\bsslc\b|\bssc\b|matric|secondary/.test(d)) return `10th pass|Matriculation|Secondary${self}`;
  // Unknown → assume a bachelor's (most applicants); user verifies at Review.
  return `Bachelors Degree|Bachelor's Degree|Bachelor|Undergraduate${self}`;
}

/** Infer a field of study when the resume doesn't state one, from skills/roles. */
function inferFieldOfStudy(r: ResumeData): string | undefined {
  const text = (
    (r.skills ?? []).join(' ') +
    ' ' +
    (r.experience ?? []).map((e) => `${e.title ?? ''} ${e.description ?? ''}`).join(' ')
  ).toLowerCase();
  if (/javascript|typescript|python|java\b|react|node|software|web ?develop|full[ -]?stack|programming|c\+\+|developer|software engineer|backend|frontend/.test(text)) {
    return 'Computer Science';
  }
  if (/data scien|machine learning|\bml\b|analytics|statistic/.test(text)) return 'Data Science';
  if (/mechanical|cad|solidworks/.test(text)) return 'Mechanical Engineering';
  if (/electrical|circuit|vlsi|embedded/.test(text)) return 'Electrical Engineering';
  return undefined;
}

/**
 * Resolver = given a resume, produce the value for a known concept.
 * Each entry maps a set of label synonyms/patterns to a resume value.
 */
type Resolver = (r: ResumeData) => string | undefined;

interface Rule {
  /** Lowercased substrings; any match wins. */
  any: string[];
  resolve: Resolver;
}

const RULES: Rule[] = [
  { any: ['first name', 'given name', 'forename'], resolve: (r) => r.firstName },
  { any: ['last name', 'family name', 'surname'], resolve: (r) => r.lastName },
  { any: ['full name', 'legal name', 'your name'], resolve: (r) => r.name },
  { any: ['email'], resolve: (r) => r.email },
  { any: ['phone', 'mobile', 'telephone', 'contact number'], resolve: (r) => r.phone },
  { any: ['city'], resolve: (r) => r.location?.city },
  { any: ['state', 'province', 'region'], resolve: (r) => r.location?.state },
  { any: ['country'], resolve: (r) => r.location?.country },
  { any: ['postal', 'zip'], resolve: (r) => r.location?.postalCode },
  { any: ['address line 1', 'street', 'address'], resolve: (r) => r.location?.city }, // best-effort
  { any: ['linkedin'], resolve: (r) => r.links?.linkedin },
  { any: ['github'], resolve: (r) => r.links?.github },
  { any: ['portfolio', 'website', 'personal site'], resolve: (r) => r.links?.portfolio },
  { any: ['summary', 'about you', 'profile', 'objective'], resolve: (r) => r.summary },
  { any: ['skills', 'technical skills', 'key skills'], resolve: (r) => r.skills?.join(', ') },
  {
    any: ['current title', 'job title', 'current position', 'most recent title', 'position title'],
    resolve: (r) => r.experience?.[0]?.title,
  },
  {
    any: ['current company', 'current employer', 'most recent employer', 'company name', 'company', 'employer'],
    resolve: (r) => r.experience?.[0]?.company,
  },
  {
    any: ['role description', 'job description', 'responsibilities', 'description', 'duties'],
    resolve: (r) => r.experience?.[0]?.description,
  },
  { any: ['school', 'university', 'institution', 'college'], resolve: (r) => r.education?.[0]?.school },
  { any: ['degree'], resolve: (r) => r.education?.[0]?.degree },
  { any: ['field of study', 'major', 'discipline'], resolve: (r) => r.education?.[0]?.field },
];

/** Normalize a label for matching: lowercase, strip required markers / punctuation. */
function norm(label: string): string {
  return label.toLowerCase().replace(/\*|\(required\)|:/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Try to resolve a field with local rules only. Returns a high-confidence mapping
 * on a clean match, or null when the field needs the AI fallback.
 */
/**
 * Build a mapping, snapping to a real option for dropdowns; null if no value/match.
 * `value` may be a "A|B|C" preference list (used for dropdowns with no resume
 * answer, e.g. "How did you hear about us?"): we keep the first option that exists.
 */
function resolve(field: FieldDescriptor, value: string | undefined, conf = 0.85): FieldMapping | null {
  if (value == null || value === '') return null;
  const candidates = value.split('|').map((s) => s.trim()).filter(Boolean);

  if (field.options && field.options.length > 0) {
    for (const c of candidates) {
      const match = bestOption(c, field.options);
      if (match) return { fieldId: field.fieldId, value: match, confidence: 0.9, source: 'heuristic' };
    }
    return null; // hand to AI to pick from options
  }
  // Options not known yet. For a dropdown, pass the whole preference list through
  // so the filler can resolve it against the live options. For a plain text field,
  // never type the raw "A|B|C" list — use only the first preference.
  const out = field.type === 'select' ? value : candidates[0];
  return { fieldId: field.fieldId, value: out, confidence: conf, source: 'heuristic' };
}

export function heuristicMap(field: FieldDescriptor, resume: ResumeData): FieldMapping | null {
  const label = norm(field.label);
  if (!label) return null;

  const section = (field.section ?? '').toLowerCase();
  const isEdu = /education/.test(section);
  const isExp = /work experience|employment/.test(section);
  const bi = field.blockIndex ?? 0; // which repeated block → which resume entry

  // Start/end dates ("From"/"To") for the right section + block. We supply the
  // resume's ISO date so the date widget gets a parseable numeric value.
  if (field.type === 'date') {
    // Standalone date QUESTION (not a work/education From–To date). A "desired /
    // available start date" → ~15 days out so the applicant can start soon. Other
    // standalone dates (e.g. date of birth) we leave for the user.
    if (!isEdu && !isExp) {
      if (/start|available|begin|join|earliest|commence/.test(label)) {
        const d = new Date();
        d.setDate(d.getDate() + 15);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
          d.getDate()
        ).padStart(2, '0')}`;
        return resolve(field, iso, 0.7);
      }
      return null;
    }
    const isFrom = label === 'from' || label.includes('start date') || label.includes('employment start');
    const isTo =
      label === 'to' || label.startsWith('to ') || label.includes('end date') || label.includes('actual or expected');
    if (isFrom) return resolve(field, isEdu ? resume.education?.[bi]?.startDate : resume.experience?.[bi]?.startDate, 0.8);
    if (isTo) {
      const v = isEdu ? resume.education?.[bi]?.endDate : resume.experience?.[bi]?.endDate;
      return v && !/present|current/i.test(v) ? resolve(field, v, 0.8) : null;
    }
    return null;
  }

  // Per-block Work Experience fields → experience[bi].
  if (isExp) {
    const exp = resume.experience?.[bi];
    if (exp) {
      if (label.includes('job title') || label === 'title' || label.includes('position title')) return resolve(field, exp.title);
      if (label.includes('company') || label.includes('employer')) return resolve(field, exp.company);
      if (label.includes('location')) return resolve(field, exp.location);
      if (label.includes('description') || label.includes('responsibilities') || label.includes('duties')) return resolve(field, exp.description);
    }
  }

  // Per-block Education fields → education[bi].
  if (isEdu) {
    const edu = resume.education?.[bi];
    if (edu) {
      if (label.includes('school') || label.includes('university') || label.includes('institution') || label.includes('college')) return resolve(field, edu.school);
      if (label.includes('degree')) return resolve(field, degreePref(edu.degree), 0.7);
      if (label.includes('field of study') || label.includes('major') || label.includes('discipline')) {
        const f = edu.field || inferFieldOfStudy(resume);
        return f ? resolve(field, f, edu.field ? 0.85 : 0.6) : null;
      }
      if (label.includes('gpa') || label.includes('overall result') || label.includes('grade')) return resolve(field, edu.gpa);
    }
  }

  // Phone fields: split the resume number across the parts correctly.
  if (label.includes('phone') || label.includes('mobile') || label.includes('telephone')) {
    // Phone Device Type is a dropdown (Mobile / Home / …), NOT the number.
    if (label.includes('device type') || label.includes('phone type')) {
      return resolve(field, 'Mobile|Cell|Mobile Phone|Cell Phone|Home|Landline', 0.7);
    }
    const { code, national } = splitPhone(resume.phone);
    // Extension: we have no value — mark resolved-but-empty so it isn't guessed.
    if (label.includes('extension') || /\bext\b/.test(label)) {
      return { fieldId: field.fieldId, value: '', confidence: 1, source: 'heuristic' };
    }
    // Country phone code → a DROPDOWN: pick the country / dial-code option.
    if (label.includes('country') || label.includes('code')) {
      const pref = [resume.location?.country, code].filter(Boolean).join('|');
      return pref ? resolve(field, pref, 0.7) : null;
    }
    // Phone number / mobile → national number (without the country code).
    return resolve(field, national || resume.phone, 0.9);
  }

  // Yes/no screening questions — always choose the CANDIDATE-FAVORABLE answer so
  // the applicant isn't screened out. The user verifies all of these at Review.
  //   → YES: authorization/eligibility, legal age, willingness/ability, consent
  //   → NO : sponsorship needed, prior/current employment here, criminal/conflict
  // Postal / ZIP / PIN code → use the resume's value, else infer a representative
  // code from the city so the required field isn't left blank (user verifies).
  if (/postal|zip|pin ?code|post ?code/.test(label)) {
    const pc = resume.location?.postalCode || postalForCity(resume.location?.city);
    return pc ? resolve(field, pc, 0.55) : null;
  }

  // Desired/expected salary or compensation → estimate from years of experience so
  // the required field isn't left blank (the user adjusts it at Review).
  if (/salary|compensation|expected pay|desired pay|annual (salary|compensation|pay)|expected ctc|ctc\b|remuneration/.test(label)) {
    const est = estimateSalary(yearsOfExperience(resume));
    return resolve(field, String(est), 0.55);
  }

  // Covid-19 vaccination status dropdown → assume fully vaccinated (most favorable;
  // user verifies). Pick whatever phrasing the dropdown offers.
  if (/covid|vaccinat/.test(label)) {
    return resolve(field, 'Fully Vaccinated|Vaccinated|Completely Vaccinated|Yes|Fully Vaccinated (2 doses)', 0.6);
  }

  const yesPattern =
    /legally authorized|authorized to work|legally permitted|permitted to work|allowed to work|eligible to work|right to work|valid work permit|have (a )?(valid )?(work permit|work authorization)|\bcitizen\b|proof of (eligibility|work|authorization)|provide proof|at least \d+|18 years|of legal age|legally able to work|willing to|open to (relocat|travel|work)|able to (relocate|travel|commute|work|start|perform|provide)|can you (start|commute|work|perform|travel|relocate)|available to start|do you agree|read and agree|agree to (the )?(terms|gdpr|notice|privacy)|i have read|do you consent|do you acknowledge|do you certify|do you accept|are you comfortable|comfortable (working|with)|do not have any (physical|medical|health)|have no (physical|medical|health)|hinder me from working|work 24\W?7|meet the (minimum )?(requirement|qualification)/;
  const noPattern =
    /sponsorship|require.*(work permit|employer support|visa|immigration)|have you (ever |previously )?(worked|been employed)|currently (working|employed|a contractor|an employee|an independent)|are you (a |an )?(current|former|previous) ?(employee|contractor|worker)|worked for .*(in the past|previously)|as a contractor|friends or relatives|relatives.{0,20}working|friends.{0,20}working|family.{0,20}(working|employed)|felony|convicted|charged|criminal|offence|warrant|summon|non.?compete|conflict of interest|been (terminated|fired|dismissed)|debarred/;
  if (yesPattern.test(label)) return resolve(field, 'Yes', 0.7);
  if (noPattern.test(label)) return resolve(field, 'No', 0.7);

  // Optional "reveal more fields" checkboxes (preferred name, local name, middle
  // name, etc.): LEAVE UNCHECKED. Ticking them exposes an extra section with its own
  // REQUIRED fields (e.g. "Preferred Name → Given Name(s)*") that then blocks the
  // step. Resolve to empty so they're neither checked nor handed to the AI (which
  // would otherwise guess "Yes" and create the problem).
  if (
    field.type === 'checkbox' &&
    /preferred name|local name|middle name|former name|maiden name|other name|additional name|previous name|different name/.test(
      label
    )
  ) {
    return { fieldId: field.fieldId, value: '', confidence: 1, source: 'heuristic' };
  }

  // Agreement / consent / certification checkboxes — tick them (user reviews later).
  // Handled BEFORE self-identification: a Terms checkbox often lives inside the
  // "Voluntary Disclosures" section, and the self-ID rule below would otherwise
  // feed it "I don't wish to answer" (which leaves the box unchecked → error).
  if (
    field.type === 'checkbox' &&
    (label.includes('i agree') || label.includes('i accept') || label.includes('i certify') ||
      label.includes('i acknowledge') || label.includes('agree to') || label.includes('by selecting the checkbox') ||
      label.includes('terms and conditions') || label.includes('consent') || label.includes('i confirm') ||
      label.includes('i understand') || label.includes('certify that') || label.includes('you agree'))
  ) {
    return resolve(field, 'Yes', 0.85);
  }

  const declineList =
    "I don't wish to answer|I do not wish to answer|Prefer not to say|Prefer not to answer|Decline to self-identify|Decline to answer|Do not wish to disclose|Not Applicable";

  // Gender self-identification: pre-fill the gender the AI inferred from the
  // applicant's name (parse-time), then fall back to a decline option so the field
  // is never left blank. The user verifies at Review. Other protected self-ID
  // (race, veteran, disability) we never guess → decline only.
  const isGender = /gender/.test(section) || /gender/.test(label);
  if (field.type !== 'checkbox' && isGender) {
    const pref = (resume.gender ? `${resume.gender}|` : '') + declineList;
    return resolve(field, pref, 0.6);
  }

  // Other voluntary self-identification — never inferred; choose a respectful
  // "prefer not to answer" option if offered. Never applies to checkboxes (those
  // are agreements, handled just above).
  const selfId = /self-identification|self identification|disclosure|veteran|disability|race|ethnic/;
  if (field.type !== 'checkbox' && (selfId.test(section) || selfId.test(label))) {
    return resolve(field, declineList, 0.6);
  }

  // "How did you hear about us?" isn't on any resume — make a sensible choice
  // (prefer LinkedIn since the resume has one), snapping to whatever the dropdown
  // actually offers. The user can change it at the Review step.
  if (label.includes('how did you hear') || label.includes('how you heard') || label === 'source') {
    // Prefer LinkedIn (a sensible professional source); the dropdown handler knows
    // LinkedIn lives under the "Social Media" category in cascading menus.
    const pref = 'LinkedIn|Indeed|Glassdoor|Company Website|Job Board|Job Posting|Referral|Other';
    return resolve(field, pref, 0.6);
  }

  for (const rule of RULES) {
    const hit = rule.any.find((kw) => label.includes(kw));
    if (!hit) continue;
    const value = rule.resolve(resume);
    if (value == null || value === '') return null; // matched concept but no data → let AI/skip decide

    // For option-based fields, only accept if the value actually matches an option.
    if (field.options && field.options.length > 0) {
      const match = bestOption(value, field.options);
      if (!match) return null; // hand to AI to pick from options
      return { fieldId: field.fieldId, value: match, confidence: 0.9, source: 'heuristic' };
    }

    // Confidence scales with specificity of the match.
    const confidence = hit.length >= 5 ? 0.95 : 0.85;
    return { fieldId: field.fieldId, value, confidence, source: 'heuristic' };
  }
  return null;
}

/** Case-insensitive option match (exact, then contains). */
export function bestOption(value: string, options: string[]): string | undefined {
  const v = value.toLowerCase().trim();
  const exact = options.find((o) => o.toLowerCase().trim() === v);
  if (exact) return exact;
  return options.find((o) => o.toLowerCase().includes(v) || v.includes(o.toLowerCase()));
}

/** Split discovered fields into the ones heuristics solved and the leftovers for AI. */
export function partitionFields(
  fields: FieldDescriptor[],
  resume: ResumeData
): { resolved: FieldMapping[]; unresolved: FieldDescriptor[] } {
  const resolved: FieldMapping[] = [];
  const unresolved: FieldDescriptor[] = [];
  for (const field of fields) {
    const m = heuristicMap(field, resume);
    if (m) resolved.push(m);
    else unresolved.push(field);
  }
  return { resolved, unresolved };
}
