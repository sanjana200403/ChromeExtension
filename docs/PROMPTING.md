# AI Prompting Strategy

Two distinct AI tasks, each using Gemini's **structured-output mode**
(`responseMimeType: application/json` + `responseSchema`) so the model is *forced*
to return JSON in the exact shape we need — no regex parsing, no "sometimes it
adds prose" failures. Source: [backend/src/gemini/prompts.ts](../backend/src/gemini/prompts.ts).

---

## 1. Resume parsing (`/parse-resume`)

**Input:** raw resume text (extracted client-side from PDF/DOCX).
**Output schema:** `ResumeData` (name, firstName, lastName, email, phone, location,
links, summary, skills[], experience[], education[], certifications[]).

**Prompt principles:**
- *Extract, don't invent.* Explicitly forbids fabricating facts.
- *Conservative inference only* — split name, derive location from the latest job
  or contact header, mark a job `current` when end date says "Present".
- *Normalization rules in-prompt* — ISO dates (`YYYY-MM`), digit-forward phone,
  deduped/trimmed skills.
- *Empty over guessing* — absent fields become `""`/`[]`, never hallucinated.

`temperature: 0.1` keeps extraction deterministic. A second, **local**
normalization pass (`normalize.ts`) enforces the same rules deterministically so
we never depend solely on the model getting formatting right.

---

## 2. Field mapping (`/map-fields`)

This is the semantic core. Only fields the **local heuristics could not resolve**
are sent — keeping calls (and cost) minimal.

**Input:** `{ resume: ResumeData, fields: FieldDescriptor[] }` where each field is
`{ fieldId, label, type, options?, required, hint? }`.
**Output schema:** `{ mappings: { fieldId, value, confidence, reasoning }[] }`.

**Prompt principles:**
- *Echo the fieldId* so we can reconcile responses unambiguously.
- *Options are a hard constraint* — for dropdowns/radios the value MUST be one of
  the supplied options, verbatim; otherwise return `""` with low confidence. The
  server-side schema + a client-side `bestOption` snap enforce this twice.
- *Custom free-text questions* ("Why do you want to work here?") get a concise,
  truthful answer **grounded only in the resume**, 2–4 sentences.
- *Unknowable eligibility questions* (work authorization, sponsorship, criminal
  history) → empty value, confidence < 0.3, so a human always decides.
- *Calibrated confidence* — 0.9+ for direct facts, 0.5–0.8 for inference, <0.4 for
  guesses. The Filler refuses to type anything below `CONFIDENCE_THRESHOLD` (0.45)
  and surfaces it for review instead.

### Example

Field: `{ label: "Are you legally authorized to work in the US?", type: "radio",
options: ["Yes", "No"] }`
→ Gemini returns `{ value: "", confidence: 0.2, reasoning: "Not stated in resume" }`
→ Filler marks it **review** (yellow) — the user answers it.

Field: `{ label: "Preferred Name", type: "text" }`
→ `{ value: "Ada", confidence: 0.8, reasoning: "Derived from first name" }`
→ Filler types "Ada".

---

## Why heuristics + AI (not AI-only)

- **Cost/latency:** ~80% of standard fields (name, email, phone, links) resolve
  for free, locally. AI handles only the ambiguous tail, in a single batched call.
- **Determinism:** known fields never depend on a model's mood.
- **Robustness:** if the AI call fails, heuristics still fill the basics.

## Model choice

`gemini-2.0-flash` for both tasks — fast, cheap, strong JSON adherence. The parse
model is configurable (`GEMINI_PARSE_MODEL`) so you can swap to `gemini-1.5-pro`
for tricky resumes without code changes.
