import type { ResumeData, FillResult, WorkdayStep, FieldDescriptor } from '@/core/types';
import { mapFields } from '@/core/mapper/semanticMap';
import { discoverFields, findNextButton } from './workday/selectors';
import { detectStep } from './workday/steps';
import { fillFields } from './filler';
import { realClick } from './dom/setNativeValue';
import { waitForSettle, waitFor } from './dom/waitForElement';
import { clearMarks } from './dom/overlay';

type Emit = (step: WorkdayStep, results: FillResult[]) => void;

/**
 * Fill the fields on the CURRENTLY visible step.
 *   discover → map (heuristic + AI) → fill → emit progress
 * Returns the per-field results so the session manager can decide whether the
 * step is complete enough to auto-advance.
 */
export async function fillCurrentStep(
  resume: ResumeData,
  emit: Emit,
  knownStep?: WorkdayStep
): Promise<FillResult[]> {
  const step = knownStep ?? detectStep();
  clearMarks(); // wipe previous outlines before re-evaluating this step
  await expandRepeatableSections(step, resume);

  const discovered = discoverFields();
  const descriptors: FieldDescriptor[] = discovered.map((d) => d.descriptor);
  const mappings = await mapFields(descriptors, resume);
  const results = await fillFields(discovered, mappings);

  emit(step, results);
  return results;
}

/**
 * "Add" repeatable sections (Work Experience) so their inputs exist before we
 * discover fields. Workday's button text is just "Add" under a "Work Experience"
 * heading, so we locate the Add button by its section, not by its own text.
 */
async function expandRepeatableSections(step: WorkdayStep, resume: ResumeData): Promise<void> {
  if (step !== 'my-experience') return;
  const wanted = Math.min(resume.experience?.length ?? 0, 6); // one block per resume role (capped)

  // Add blocks until we have one per role. Guarded against runaway: we stop the
  // moment a click fails to increase the count, so a mis-detected button can't
  // spawn dozens of blocks (the earlier "21 blocks" bug).
  let safety = wanted + 2;
  while (countExperienceBlocks() < wanted && safety-- > 0) {
    const before = countExperienceBlocks();
    const addBtn = findSectionAddButton(/work experience|employment history|^experience$/i);
    if (!addBtn) break;
    realClick(addBtn);
    await waitForSettle(600, 5000);
    if (countExperienceBlocks() <= before) break; // no new block appeared → stop
  }
}

/**
 * Count Work Experience entry blocks. Each block renders a required "Job Title"
 * field, so counting those is the most reliable signal across Workday tenants.
 */
function countExperienceBlocks(): number {
  return Array.from(document.querySelectorAll('label')).filter((l) =>
    /^job title\b/i.test((l.textContent ?? '').trim())
  ).length;
}

/**
 * Find the "Add" button belonging to a section whose heading matches `title`.
 * Workday renders `<h3>Work Experience</h3> … <button>Add</button>` inside a
 * shared container, so we match the heading then hunt nearby for the Add button.
 */
function findSectionAddButton(title: RegExp): HTMLElement | null {
  const headings = Array.from(
    document.querySelectorAll<HTMLElement>('h2, h3, h4, label, legend, [data-automation-id]')
  ).filter((h) => {
    const t = (h.textContent ?? '').trim();
    return t.length > 0 && t.length < 40 && title.test(t);
  });

  for (const heading of headings) {
    let container: Element | null = heading;
    for (let up = 0; up < 5 && container; up++) {
      const btn = Array.from(
        container.querySelectorAll<HTMLElement>('button, [role="button"]')
      ).find((b) => /^\s*add\b/i.test(b.textContent ?? '') && !(b as HTMLButtonElement).disabled);
      if (btn) return btn;
      container = container.parentElement;
    }
  }
  return null;
}

/** Is a Workday validation error currently shown (so we did NOT advance)? */
function hasValidationError(): boolean {
  if (/errors?\s+found/i.test(document.body.innerText)) return true;
  const alerts = document.querySelectorAll(
    '[role="alert"], [data-automation-id*="errorMessage" i], [data-automation-id*="error" i]'
  );
  for (const a of alerts) {
    const el = a as HTMLElement;
    const visible = el.offsetParent !== null || el.getClientRects().length > 0;
    if (visible && /required|must have a value|error/i.test(el.textContent ?? '')) return true;
  }
  return false;
}

/** The current step's main heading text (changes when we actually advance). */
function stepHeading(): string {
  const h = document.querySelector('h1, h2, [data-automation-id="pageHeader"]');
  return (h?.textContent ?? '').trim();
}

/**
 * Click the step's primary "Save and Continue / Next" button and report whether we
 * ACTUALLY advanced. Crucially, a validation error (the "Errors Found" banner) means
 * we did NOT advance — even though it changes the page text — so we return false and
 * let the caller hand off to the user instead of re-filling the same step forever.
 */
export async function clickNext(): Promise<boolean> {
  const stepBefore = detectStep();
  const headingBefore = stepHeading();
  const next = findNextButton();
  if (!next) return false;
  realClick(next);

  const outcome = await waitFor(
    () => {
      if (hasValidationError()) return 'blocked';
      if (detectStep() !== stepBefore) return 'advanced';
      const h = stepHeading();
      if (h && h !== headingBefore) return 'advanced';
      return null;
    },
    { timeout: 8000 }
  );
  await waitForSettle(500, 6000);

  if (outcome === 'advanced') return true;
  if (outcome === 'blocked') return false;
  // Timed out with no clear signal — confirm directly: errors present = not advanced.
  if (hasValidationError()) return false;
  return detectStep() !== stepBefore || (stepHeading() !== headingBefore && stepHeading() !== '');
}

/** Click the final Submit button on the Review step (only after user confirm). */
export async function submitApplication(): Promise<boolean> {
  const btn = Array.from(document.querySelectorAll<HTMLElement>('button, [role="button"]')).find(
    (b) => /^submit$/i.test((b.textContent ?? '').trim()) && !(b as HTMLButtonElement).disabled
  );
  if (!btn) return false;
  realClick(btn);
  await waitForSettle(800, 8000);
  return true;
}
