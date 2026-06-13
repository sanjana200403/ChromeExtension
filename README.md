# AI Workday Autofill

An AI-powered Chrome extension (**Manifest V3**) that automatically fills job
applications on **Workday** career portals. Upload a résumé, let AI structure it,
and the extension maps your data to every field across Workday's multi-step flow —
stopping at the **Review** step so **you** confirm before anything is submitted.

> Built for the assignment *"Advanced Job Application Automation for Workday (AI-Driven)."*
> AI provider: **Google Gemini**, called through a secure local backend proxy so the
> API key is never shipped inside the extension.

Tested across multiple live tenants — NVIDIA, Netflix, Clearwater Analytics, Medline,
R1 RCM — which deliberately differ in layout, widget types, and question sets.

---

## Table of contents

1. [How it works (60 seconds)](#how-it-works-60-seconds)
2. [Repository layout](#repository-layout)
3. [Setup instructions](#setup-instructions)
4. [Architecture design](#architecture-design)
5. [AI prompting strategy](#ai-prompting-strategy)
6. [How the hard parts work](#how-the-hard-parts-work-workday-dom)
7. [Safety & constraints honored](#safety--constraints-honored)
8. [Testing](#testing)
9. [Limitations](#limitations)

---

## How it works (60 seconds)

```
Résumé (PDF / DOCX)
   │  pdf.js / mammoth  →  raw text
   ▼
Backend proxy  →  Gemini (JSON mode)  →  structured ResumeData
   ▼
You review the parsed data in the popup
   ▼
Content script on the Workday tab:
   detect step → discover fields → map (heuristics + Gemini) → fill → advance…
   ▼
Stops at Review  →  you click "Confirm & submit"
```

Four modules, exactly as the brief asks: **Parser → Mapper → Filler → Navigator**,
coordinated by a persistent **Session** manager that survives Workday's full-page
navigations between steps.

---

## Repository layout

```
backend/      Secure Express proxy that holds the Gemini API key
extension/    The Manifest V3 Chrome extension (Vite + React + TypeScript)
docs/         Deep-dive notes (ARCHITECTURE, PROMPTING, LIMITATIONS)
e2e/          Playwright scaffold for driving a real Workday page
```

Key source files:

| Area | File |
|---|---|
| Résumé text extraction (PDF/DOCX) | `extension/src/core/parser/extractText.ts` |
| Heuristic field mapping | `extension/src/core/mapper/heuristics.ts` |
| AI mapping fallback | `extension/src/core/mapper/semanticMap.ts` |
| Field discovery (generic, no hardcoded selectors) | `extension/src/content/workday/selectors.ts` |
| Widget drivers (text/select/date/radio/checkbox/file) | `extension/src/content/workday/widgets.ts` |
| React-safe value setting (the core DOM trick) | `extension/src/content/dom/setNativeValue.ts` |
| Filler (write values, never overwrite, flag low-confidence) | `extension/src/content/filler.ts` |
| Navigator (discover → map → fill → next) | `extension/src/content/navigator.ts` |
| Persistent multi-step session | `extension/src/content/session.ts` |
| Backend Gemini client + prompts | `backend/src/gemini/{client,prompts}.ts` |

---

## Setup instructions

### Prerequisites
- Node.js 18+
- Google Chrome
- A free Gemini API key → https://aistudio.google.com/app/apikey

### 1. Backend (holds the API key — never shipped in the extension)

```bash
cd backend
cp .env          # then edit .env and paste your GEMINI_API_KEY
npm install
npm run start                 # → http://localhost:8787   (or: npm run dev to watch)
```

`.env` keys:

```ini
GEMINI_API_KEY=your-gemini-api-key-here
GEMINI_PARSE_MODEL=gemini-2.5-flash          # parsing (larger context, higher quality)
GEMINI_MAP_MODEL=gemini-2.5-flash-lite       # mapping (fast + cheap, called often)
GEMINI_FALLBACK_MODEL=gemini-2.5-flash-lite  # used if the primary is rate-limited
PORT=8787
```

> `.env` is gitignored; only the placeholder `.env.example` is committed.

### 2. Extension (production build — recommended)

```bash
cd extension
npm install
npm run build                 # outputs ./dist
```

Load it in Chrome:

1. Open `chrome://extensions`
2. Enable **Developer mode** (top-right)
3. **Load unpacked** → select `extension/dist`

> **Always load `extension/dist` (the production build).** The CRXJS dev server
> (`npm run dev`) needs a live Vite process and can show a *"CRXJS DEV MODE — cannot
> connect"* overlay; the production build has no such dependency. After any code
> change: `npm run build`, then click **↻** on the extension in `chrome://extensions`.

### 3. Use it

1. Make sure the backend is running.
2. Open a Workday "Apply" page (e.g. an `*.myworkdayjobs.com/.../apply/applyManually` flow).
3. Click the extension icon → **upload your PDF/DOCX résumé** (parsed once, then remembered).
4. Review the parsed data → **Start autofill**.
5. The extension fills each step and **stops at Review**. Check the page, then **Confirm & submit**.

The popup can be closed while it runs — the on-page panel (bottom-right) keeps you
posted, and the session continues across step navigations.

---

## Architecture design

### Two processes

- **Extension (client):** all DOM work, résumé text extraction, heuristic mapping,
  filling, navigation, and the persistent session. Pure browser code.
- **Backend (server):** a thin Express proxy that holds the Gemini key and exposes
  `POST /api/parse-resume` and `POST /api/map-fields`. This is the only place the key
  lives, satisfying the *"handle sensitive data securely"* constraint.

### The five modules

1. **Parser** — `extractText.ts` pulls raw text from PDF (pdf.js) or DOCX (mammoth)
   **in the extension**, then the backend asks Gemini to convert it to a strict
   `ResumeData` JSON (Gemini *structured output* mode, so it can't return malformed
   JSON). `normalize.ts` cleans dates/phones/whitespace.

2. **Mapper** — *heuristics first, AI as fallback*:
   - `heuristics.ts` resolves the bulk of fields with a synonym/pattern table
     (`"Given Name" → firstName`, phone splitting, date inference, candidate-favorable
     yes/no answers, postal/degree/field-of-study normalization, …). Fast, free,
     deterministic, and quota-proof.
   - Whatever heuristics can't resolve confidently is sent to Gemini
     (`semanticMap.ts` → backend `map-fields`) with the field label + options, and it
     returns a best-fit value with a confidence score.

3. **Filler** — `filler.ts` + `widgets.ts` write values to the page. Guarantees from
   the brief: **never overwrites** a field that already has a valid value, **never
   types low-confidence answers** (flags them for you instead), and **records every
   action** for the review panel.

4. **Navigator** — `navigator.ts` discovers the current step's fields generically
   (`selectors.ts`), expands repeatable sections (multiple Work Experience blocks),
   maps + fills them, and detects/clicks the real "Save and Continue" button — only
   reporting success when the step **actually** advanced (not when an error banner
   merely changed the page text).

5. **Session** — `session.ts` ties it together across Workday's multi-page flow. It
   lives in `chrome.storage.local` so it survives navigations, uses a
   `MutationObserver` (debounced) to fill each new step as it renders, **auto-advances**
   when a step is satisfied, **retries once**, and if a step still can't be completed
   automatically it **pauses and asks you** (highlighting the field), then resumes on
   the next step. It **stops at Review** and **never touches login screens**.

### Adapting to UI changes (no hardcoded-selectors-only)

Discovery prefers Workday's stable `data-automation-id` attributes, then falls back to
ARIA roles, `<label>`/`<legend>` text, and structural cues. There is **no per-posting
selector list** — fields are discovered generically on whatever step is rendered and
described to the mapper, which is what lets the same code handle NVIDIA, Netflix,
Clearwater, Medline, and R1 despite their different layouts.

---

## AI prompting strategy

Two specialized prompts (`backend/src/gemini/prompts.ts`), both using Gemini's
**structured-output / JSON mode** with a `responseSchema`, so the model is forced to
return valid, typed JSON.

### 1. Résumé parsing prompt
- Input: raw résumé text. Output: a strict `RESUME_SCHEMA` (name, contact, location,
  links, skills, experience[], education[], certifications[]).
- Rules: *extract what's present, don't invent;* split `name` → first/last; derive
  `location` from the contact header/most-recent job; normalize dates to ISO and phones
  to `+<country><number>`; dedupe skills.
- **Conservative inference for missing-but-derivable fields** (the "infer implicit
  information" requirement): a representative postal code from the city, a
  dropdown-friendly field of study from the degree + skills, and a likely gender from
  the first name **only when clearly indicative** (left blank otherwise).

### 2. Field-mapping prompt
- Input: the résumé JSON + the list of fields heuristics couldn't resolve (each with its
  label, type, and dropdown options). Output: `{fieldId, value, confidence, reasoning}` per field.
- Rules: for option fields the value **must** be one of the provided options verbatim;
  free-text answers must be grounded only in the résumé; **work-authorization /
  sponsorship** questions get the most-likely answer for an active applicant at
  moderate confidence (flagged for the user to verify); **protected self-ID**
  (gender/race/veteran/disability/criminal history) is left blank for a human; and it
  **never ticks "reveal more fields" checkboxes** (e.g. "I have a preferred name") that
  would create new required fields.

### Why heuristics first
~90% of fields are resolved locally with zero API calls — instant, free, and immune to
Gemini's free-tier daily quota. The client fails fast on quota-exhaustion errors and
the heuristics carry the load, so the extension stays usable even when the AI is
rate-limited. The model is reserved for genuinely ambiguous labels and free-text
questions where semantic understanding adds value (the brief's 25% "AI field mapping"
weight).

---

## How the hard parts work (Workday DOM)

Workday is a React app whose widgets ignore naïve scripting. The techniques that make
automation reliable (in `dom/setNativeValue.ts` and `workday/widgets.ts`):

- **Committing text to React state.** Setting `input.value` is ignored on re-render.
  We set the value through the browser's native editing pipeline
  (`document.execCommand('insertText')`), reset React's hidden `_valueTracker`, **and
  call the input's own React `onChange`/`onBlur` handlers directly** — this is what
  makes a field actually register instead of showing text while Workday still reports
  "required". A keystroke simulation is the fallback.
- **Clearing stale validation.** After filling, a full focus→blur→focusout (plus React
  `onBlur`) re-validates the field so the red "required" error clears on its own.
- **Date pickers.** Month/Day/Year **spinbutton** inputs only commit to real
  per-character keystrokes, so we replay keydown/input/keyup, then fire React onChange.
- **Dropdowns / prompts.** Workday renders these many ways — `<select>`, role=listbox,
  searchable comboboxes, and **cascading menus** (category → leaf) whose rows often
  carry **no ARIA role**. The engine: opens the control (click → keyboard → icon as
  fallbacks), reads options even when role-less, matches by exact text in
  candidate-priority order, types into the menu's search box for long/nested lists
  (e.g. "How did you hear about us?" → *Job Boards → LinkedIn*), and drills categories
  when needed.
- **Repeatable sections.** Adds one Work Experience block per résumé role (capped,
  with a runaway guard) before discovering fields.
- **Multi-step loop control.** The step "fingerprint" counts only stable field
  containers (not the error banner or transient menus), so the same step is never
  re-filled in a loop; `clickNext` distinguishes a real advance from a validation block.

---

## Safety & constraints honored

- **Never bypasses authentication** — stops at login / create-account screens.
- **Never auto-submits** — halts at Review; submission requires your explicit click.
- **Never overwrites** a field that already has a valid value (Workday-prefilled data
  is kept).
- **Low-confidence and protected answers are flagged**, not guessed; after two failed
  tries on a step it hands that field to you and continues from the next step.
- **API key stays server-side** in the backend proxy; only the placeholder is committed.

---

## Testing

```bash
cd extension && npm test      # vitest: mapper heuristics + normalization
```

Manual end-to-end testing was done across NVIDIA, Netflix, Clearwater Analytics,
Medline, and R1 RCM postings with PDF and DOCX résumés, verifying field-mapping
accuracy, completion of each step, recovery from validation errors, and stability
across the tenants' UI variations. A Playwright scaffold lives in [e2e/](e2e/).

---

## Limitations

- **"How did you hear about us?" cascading menus vary wildly per tenant** (different
  categories, role-less rows, sometimes no LinkedIn option). The engine picks the
  closest valid option; on the rare menu that defeats it, the extension asks you to pick
  that one field (two clicks) and then continues automatically.
- **Free-tier Gemini quota** is small. When it's exhausted the extension falls back to
  heuristics (which cover most fields) and fast-fails the AI call; parsing quality and
  ambiguous free-text answers degrade until the daily quota resets.
- **Inferred values are best-effort placeholders** — desired salary (scaled by years of
  experience), desired start date (today + 15 days), postal code (from city), degree
  level, and field of study. They satisfy required fields so the flow proceeds; verify
  them at the Review step.
- **Résumé parsing quality bounds everything downstream.** Unusual résumé layouts can
  produce imperfect dates/sections, which then flow into the form (e.g. identical
  job dates). Correct these at Review.
- **File uploads to Workday** (attaching the résumé to the application itself) are not
  automated end-to-end on every tenant; the extension focuses on form fields.
- **Workday-only.** Discovery is tuned to Workday's `data-automation-id` + ARIA
  patterns; other ATS platforms are out of scope.
- **Some answers are assumptions you should confirm** — eligibility/sponsorship/work
  authorization are pre-filled the common-case way and flagged for your review, never
  asserted as fact.

> A development-only diagnostic (`console.warn('[AIFill dropdown] …')`) is emitted while
> filling dropdowns to aid debugging tenant-specific widgets; it is harmless and can be
> removed for a release build.
