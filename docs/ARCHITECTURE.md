# Architecture

## Goals

Workday is hard to automate because forms are **multi-step**, **React-rendered**,
**lazily loaded**, and **change layout often**. The design tackles each with a
specific technique rather than brittle hardcoded selectors.

| Workday problem | Technique used |
|---|---|
| Hashed/unstable CSS classes | Select by `data-automation-id` → ARIA → label text → AI fallback |
| React ignores `el.value = x` | Native value setter + dispatch `input`/`change`/`blur` ([setNativeValue.ts](../extension/src/content/dom/setNativeValue.ts)) |
| Lazy / delayed rendering | `MutationObserver`-based `waitForElement` / `waitForSettle` |
| Multi-step navigation | Navigator state machine: detect → fill → next → wait → repeat |
| Custom questions | Heuristic table first, Gemini fallback with confidence |
| Don't overwrite valid data | Filler skips fields that already have a value |
| Security | API key lives only in the backend proxy |


## The four required modules

### Parser — `core/parser/`
`extractText.ts` routes the uploaded file to **pdf.js** (PDF) or **mammoth**
(DOCX) and returns raw text. That text goes to the backend `/parse-resume`, which
prompts Gemini in **JSON mode** (`responseSchema`) to emit a strict `ResumeData`
object. `normalize.ts` then cleans it locally — splits the name, dedupes skills,
normalizes phone, infers location, flags the current job.

### Mapper — `core/mapper/`
The critical 25%. For each discovered field:
1. `heuristics.ts` tries a synonym table (`"Given Name"/"Legal Name" → firstName`)
   with fuzzy option-matching. Free and instant; resolves ~80% of standard fields.
2. Whatever is left is **batched in one call** to `/map-fields`, where Gemini
   returns `{ value, confidence, reasoning }` per field. `semanticMap.ts`
   reconciles option fields (snaps the value to a real option or drops it) and
   tags low-confidence answers for human review.

### Filler — `content/filler.ts` + `workday/widgets.ts`
Given fields + mappings, writes values via the right widget handler (text, Workday
dropdown, 3-input date picker, radio, checkbox, file). Guarantees: never
overwrites a pre-filled field, never types below the confidence threshold, records
a `FillResult` for every field for the review screen.

### Navigator — `content/navigator.ts`
The state machine: `detectStep → discover → map → fill → emit → (clickNext, wait)
→ repeat`, with a loop guard and a "same step twice = validation blocked" check.
It **stops at login** (never bypass auth) and **stops at Review** (submit only on
explicit user confirmation).

## Data & control flow

1. Popup extracts resume text locally → `PARSE_RESUME` to SW → Gemini → `ResumeData` (cached in `chrome.storage.local`).
2. User reviews data → **Start autofill** → `START_AUTOFILL` to the content script.
3. Navigator runs the step loop; Mapper calls back through the SW to `/map-fields` as needed.
4. Content script streams `FILL_PROGRESS` / `STEP_CHANGED` / `AUTOFILL_DONE` to the popup.
5. At Review, the popup shows a summary; **Confirm & submit** → `CONFIRM_SUBMIT` → Navigator clicks Submit.

## Why a backend proxy

Putting an API key in an extension exposes it to anyone who inspects the bundle.
The proxy keeps `GEMINI_API_KEY` server-side, lets us swap models or add
rate-limiting/caching centrally, and keeps the extension free of provider SDKs.
