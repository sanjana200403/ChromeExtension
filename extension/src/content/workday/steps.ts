import type { WorkdayStep } from '@/core/types';

/**
 * Fingerprint the current Workday step. We look at the progress/header text and
 * known automation ids rather than the URL, since Workday keeps a single-page
 * shell URL across most steps.
 */
export function detectStep(): WorkdayStep {
  const text = (document.body.innerText || '').toLowerCase();
  const auto = (sel: string) => document.querySelector(`[data-automation-id="${sel}"]`) != null;

  // Auth screens.
  if (
    auto('signInLink') ||
    auto('createAccountLink') ||
    /create account|sign in|password/.test(text) && document.querySelector('input[type="password"]')
  ) {
    return 'login';
  }

  // Active progress-bar label is the most reliable signal when present.
  const active = document.querySelector(
    '[data-automation-id="progressBar"] [aria-current="step"], [data-automation-id*="progressBarActiveStep"]'
  );
  const activeLabel = (active?.textContent ?? '').toLowerCase();
  const stepText = activeLabel || text;

  if (/voluntary|disclos|self-identif|veteran|disability/.test(stepText)) return 'voluntary-disclosures';
  if (/review/.test(stepText) && /submit/.test(text)) return 'review';
  if (/my experience|work experience|education|resume\/cv|websites|skills/.test(stepText)) return 'my-experience';
  if (/application questions|questionnaire|additional information/.test(stepText)) return 'application-questions';
  if (/my information|personal information|contact|name|how did you hear/.test(stepText)) return 'my-information';

  return 'unknown';
}

/** Human-readable step name for the UI. */
export const STEP_LABELS: Record<WorkdayStep, string> = {
  login: 'Sign in / Create account',
  'my-information': 'My Information',
  'my-experience': 'My Experience',
  'application-questions': 'Application Questions',
  'voluntary-disclosures': 'Voluntary Disclosures',
  review: 'Review',
  unknown: 'Unknown step',
};
