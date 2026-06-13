import type { FillResult, WorkdayStep } from '@/core/types';
import { STEP_LABELS } from '@/content/workday/steps';

const ORDER: WorkdayStep[] = [
  'my-information',
  'my-experience',
  'application-questions',
  'voluntary-disclosures',
  'review',
];

export function ProgressView({
  currentStep,
  results,
}: {
  currentStep: WorkdayStep;
  results: FillResult[];
}) {
  const filled = results.filter((r) => r.status === 'filled').length;
  const needsReview = results.filter(
    (r) => r.status === 'low-confidence' || r.status === 'failed'
  );

  return (
    <div className="card">
      <div className="steps">
        {ORDER.map((s, i) => (
          <span key={s} className={s === currentStep ? 'active' : ''}>
            {STEP_LABELS[s]}
            {i < ORDER.length - 1 ? ' → ' : ''}
          </span>
        ))}
      </div>

      <div className="muted">
        {filled} field(s) filled
        {needsReview.length > 0 && `, ${needsReview.length} need your attention`}
      </div>

      {results.map((r) => (
        <div className="result" key={r.fieldId + r.label}>
          <span className="lbl" title={r.label}>
            {r.label}
          </span>
          <span className="val" title={r.value}>
            {r.value}
          </span>
          <span className={`pill ${r.status}`}>{labelFor(r.status)}</span>
        </div>
      ))}
    </div>
  );
}

function labelFor(status: FillResult['status']): string {
  switch (status) {
    case 'filled':
      return 'filled';
    case 'skipped-prefilled':
      return 'kept';
    case 'low-confidence':
      return 'review';
    case 'failed':
      return 'failed';
  }
}
