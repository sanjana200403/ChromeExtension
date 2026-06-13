# Limitations & Known Gaps

Honest accounting of where this prototype stops, and why.

## By design (safety)

- **No auth bypass.** The Navigator stops at login/create-account screens. You must
  sign in yourself; Workday requires an account to apply.
- **No silent submit.** Automation halts at the Review step. Submission only happens
  on an explicit "Confirm & submit" click.
- **Eligibility questions are left blank.** Work authorization, visa sponsorship,
  veteran/disability status, and criminal-history questions are intentionally not
  auto-answered — they're flagged for you.
- **ToS caution.** Auto-submitting real applications to live employers may violate
  their terms. Prefer stopping at Review, or test against a Workday sandbox.

## Technical

- **Selector drift.** We prefer `data-automation-id` (stable) and fall back to
  ARIA/label text, but a major Workday redesign could still break field discovery.
  The AI mapper degrades gracefully; the Filler does not invent selectors.
- **Repeatable sections** (multiple work experiences / education) are partially
  handled: the Navigator clicks "Add" up to a cap, but precise round-tripping of
  N resume items into N Workday blocks (and matching each sub-field) is best-effort.
- **Date pickers** assume Workday's 3-input (MM/DD/YYYY) pattern. Calendar-popup-only
  variants are not yet driven.
- **Shadow DOM.** Current discovery queries the light DOM. Workday mostly uses light
  DOM with `data-automation-id`, but any shadow-root widgets would need a recursive
  query (straightforward to add in `selectors.ts`).
- **Single batched AI call per step.** Very large steps could hit token limits; we
  cap resume text at 30k chars and could page fields if needed.
- **File upload to Workday's resume field** uses a `DataTransfer` injection, which
  works in most Chromium builds but isn't guaranteed across every Workday upload widget.

## Product / UX

- Parsed resume data is **review-only** in the popup; inline editing of fields before
  autofill is a natural next step (the data is already in `chrome.storage.local`).
- No persistence of multiple resume profiles.
- Progress UI shows per-field results but not a full diff against the live page.

## Testing

- Unit tests cover the mapper heuristics and normalization. End-to-end Workday runs
  depend on live postings (which change), so the Playwright harness in `e2e/` is a
  starting scaffold rather than a sealed regression suite.

## Suggested next steps

1. Inline editing of parsed data + multiple saved profiles.
2. Recursive shadow-DOM discovery and calendar-popup date support.
3. Per-item repeatable-section mapping (experience/education round-trip).
4. Response caching in the backend keyed by `(label, options)` to cut AI calls.
5. Optional on-page overlay (instead of popup) for in-context review.
