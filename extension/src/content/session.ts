import type { ResumeData, FillResult, WorkdayStep, Message } from '@/core/types';
import { fillCurrentStep, clickNext } from './navigator';
import { detectStep, STEP_LABELS } from './workday/steps';
import { waitForSettle } from './dom/waitForElement';
import { updatePanel, removePanel, clearMarks } from './dom/overlay';

/**
 * Drives a persistent autofill SESSION across Workday's multi-step flow without
 * requiring the popup to stay open.
 *
 *   - On Start (or page reload while a session is active) it fills the current step.
 *   - A MutationObserver watches for the next step rendering; when the user clicks
 *     "Save and Continue", the new step auto-fills itself.
 *   - If a step is fully satisfied (no required field left for the user) AND
 *     auto-advance is on, it clicks Next itself.
 *   - It PAUSES (does not loop) on a step that still needs the user, and STOPS at
 *     the Review step (for confirmation) and at login screens (never bypass auth).
 *
 * The session lives in chrome.storage.local so it survives Workday's full-page
 * navigations between steps.
 */

interface SessionState {
  active: boolean;
  resume: ResumeData | null;
  autoAdvance: boolean;
}

const state: SessionState = { active: false, resume: null, autoAdvance: true };
let observer: MutationObserver | null = null;
let handledSig = '';
let working = false;
let pending = false;

function emit(msg: Message) {
  chrome.runtime.sendMessage(msg).catch(() => {});
}

/** Pause on a step that needs the user: update the on-page panel + notify popup. */
function pauseForUser(step: WorkdayStep, pending: number, results: FillResult[]): void {
  const text =
    pending > 0
      ? `${pending} field(s) need you — outlined in yellow on the page. Fill them, then click “Save and Continue”.`
      : `Fill anything outlined, then click “Save and Continue”. The next step fills automatically.`;
  updatePanel({ step: STEP_LABELS[step] ?? 'Step', state: 'paused', message: text, results });
  emit({ type: 'STEP_PAUSED', step, pending });
}

/**
 * A fingerprint of the current step so we fill each distinct step only once.
 * Based on the COUNT of form controls (which a validation/error banner does NOT
 * change) rather than page text — otherwise the "Errors Found" banner rewrites the
 * fingerprint, the step looks "new", and we re-fill + re-try-advance in a loop.
 */
function stepSignature(step: WorkdayStep): string {
  // Count ONLY formField containers: these are stable while a dropdown/menu opens
  // and closes during our own filling (the menu's listbox renders in a body portal,
  // not inside a formField), and the "Errors Found" banner adds none either. Using
  // volatile controls here caused the same step to look "new" and re-fill in a loop.
  const formFields = document.querySelectorAll('[data-automation-id^="formField"]').length;
  return `${step}::${location.pathname}::${formFields}`;
}

async function handleStep(): Promise<void> {
  if (!state.active || !state.resume) return;
  if (working) {
    pending = true; // coalesce bursts of mutations into one more pass
    return;
  }
  working = true;
  try {
    await waitForSettle(450, 6000);
    const step = detectStep();

    // Never touch auth screens.
    if (step === 'login') {
      emit({ type: 'STEP_CHANGED', step });
      await stopSession();
      return;
    }

    const sig = stepSignature(step);
    if (sig === handledSig) return; // already processed this exact step
    handledSig = sig;

    // Stop at Review so submission requires explicit user confirmation.
    if (step === 'review') {
      state.active = false;
      await chrome.storage.local.set({ autofillActive: false });
      clearMarks();
      updatePanel({
        step: 'Review',
        state: 'done',
        message: 'All steps filled. Review the page, then submit when you’re ready.',
      });
      emit({ type: 'AUTOFILL_DONE', atReview: true });
      return;
    }

    const label = STEP_LABELS[step] ?? 'Step';
    emit({ type: 'STEP_CHANGED', step });
    updatePanel({ step: label, state: 'working', message: 'Reading and filling this step…' });

    const runFill = () =>
      fillCurrentStep(state.resume!, (s, r) => {
        emit({ type: 'FILL_PROGRESS', step: s, results: r });
        updatePanel({ step: label, state: 'working', message: 'Filling…', results: r });
      });
    const pendingOf = (rs: FillResult[]) =>
      rs.filter((r) => r.status === 'low-confidence' || r.status === 'failed').length;

    let results = await runFill();
    let pendingCount = pendingOf(results);

    if (!state.autoAdvance) {
      pauseForUser(step, pendingCount, results);
      return;
    }

    // Try to advance. If Workday blocks, make ONE more full pass (re-fill + retry)
    // — Workday often accepts a value on the second attempt once the page settles.
    updatePanel({ step: label, state: 'working', message: 'Moving to the next step…', results });
    let advanced = await clickNext();
    if (!advanced) {
      updatePanel({ step: label, state: 'working', message: 'Some fields need another pass — retrying…', results });
      await waitForSettle(300, 3000);
      results = await runFill();
      pendingCount = pendingOf(results);
      advanced = await clickNext();
    }

    if (advanced) {
      handledSig = ''; // a new step rendered → let the observer handle it
    } else {
      // Two attempts couldn't get past this step. Per policy, hand off: mark the
      // unfilled field(s) and ask the user to complete them + click Save & Continue;
      // autofill resumes automatically on the next step. handledSig stays = this
      // step's sig so we don't re-fill in a loop.
      updatePanel({
        step: label,
        state: 'paused',
        message:
          pendingCount > 0
            ? `I couldn't auto-fill ${pendingCount} field(s) after 2 tries — they're outlined in yellow. Please complete them and click “Save and Continue”; I'll take over again on the next step.`
            : `I couldn't get past this step automatically. Please complete the highlighted field(s) and click “Save and Continue”; I'll continue from the next step.`,
        results,
      });
      emit({ type: 'STEP_PAUSED', step, pending: pendingCount });
    }
  } finally {
    working = false;
    if (pending) {
      pending = false;
      void handleStep();
    }
  }
}

function attachObserver() {
  if (observer) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  observer = new MutationObserver(() => {
    if (!state.active) return;
    clearTimeout(timer);
    timer = setTimeout(() => void handleStep(), 350); // debounce
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

/** Begin a new session (from the popup's "Start autofill"). */
export async function startSession(resume: ResumeData, autoAdvance: boolean): Promise<void> {
  state.active = true;
  state.resume = resume;
  state.autoAdvance = autoAdvance;
  handledSig = '';
  await chrome.storage.local.set({ autofillActive: true, autoAdvance, resume });
  attachObserver();
  await handleStep();
}

/** Re-attach a session after a step navigation reloaded the content script. */
export async function resumeSessionIfActive(): Promise<void> {
  const s = await chrome.storage.local.get(['autofillActive', 'autoAdvance', 'resume']);
  if (s.autofillActive && s.resume) {
    state.active = true;
    state.resume = s.resume as ResumeData;
    state.autoAdvance = s.autoAdvance !== false;
    handledSig = '';
    attachObserver();
    await handleStep();
  }
}

export async function stopSession(): Promise<void> {
  state.active = false;
  state.resume = null;
  observer?.disconnect();
  observer = null;
  removePanel();
  clearMarks();
  await chrome.storage.local.set({ autofillActive: false });
}

export function isSessionActive(): boolean {
  return state.active;
}
