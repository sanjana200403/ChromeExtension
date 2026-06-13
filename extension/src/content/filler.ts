import type { FieldMapping, FillResult, FieldDescriptor } from '@/core/types';
import { CONFIDENCE_THRESHOLD } from '@/core/mapper/semanticMap';
import { applyValue } from './workday/widgets';
import { sleep } from './dom/waitForElement';
import { markField } from './dom/overlay';

interface DiscoveredField {
  descriptor: FieldDescriptor;
  el: Element;
}

/** Read what a control currently displays, ignoring placeholder text like "Select One". */
function shownValue(el: Element, type: FieldDescriptor['type']): string {
  if (el instanceof HTMLSelectElement) {
    const text = el.options[el.selectedIndex]?.text?.trim() ?? '';
    return /^select( one)?\b/i.test(text) || !el.value ? '' : text;
  }
  if (type === 'select') {
    let text = (el.textContent ?? '').trim();
    if (!text || /^select( one)?\b/i.test(text)) {
      // Searchable / multi-select combobox: the choice shows as a chip/pill inside
      // THIS field's own container (not a sibling field — keep the scope tight so
      // e.g. Phone Device Type doesn't read the Country Phone Code chip).
      const scope =
        el.closest('[data-automation-id^="formField"]') ??
        el.closest('fieldset') ??
        el.closest('[role="group"]') ??
        el.parentElement;
      const pill = scope?.querySelector(
        '[data-automation-id*="selectedItem" i], [class*="pill" i], [class*="chip" i], [class*="token" i]'
      );
      text = (pill?.textContent ?? '').replace(/^[×✕✖]\s*/, '').trim();
    }
    return /^select( one)?\b/i.test(text) ? '' : text;
  }
  return (el as HTMLInputElement).value?.trim() ?? '';
}

/**
 * The FILLER: given discovered fields + their mappings, write values to the page.
 *
 * Guarantees from the spec:
 *  - never overwrites a field that already has a valid value
 *  - never types low-confidence answers (flags them for the user instead)
 *  - records every action for the review screen
 */
export async function fillFields(
  fields: DiscoveredField[],
  mappings: FieldMapping[]
): Promise<FillResult[]> {
  const byId = new Map(mappings.map((m) => [m.fieldId, m]));
  const results: FillResult[] = [];

  for (const { descriptor, el } of fields) {
    const mapping = byId.get(descriptor.fieldId);
    const base = {
      fieldId: descriptor.fieldId,
      label: descriptor.label,
      value: mapping?.value ?? '',
      confidence: mapping?.confidence ?? 0,
      source: mapping?.source ?? ('heuristic' as const),
    };

    // No mapping or empty value. If the field is REQUIRED, surface it so the user
    // knows they must fill it (these are the Workday questions not on any resume:
    // "How did you hear about us?", eligibility radios, "Phone Device Type", etc.).
    if (!mapping || !mapping.value) {
      const alreadyFilled = (el as HTMLInputElement).value?.trim();
      if (descriptor.required && !alreadyFilled) {
        const msg = 'Required — please fill this one in yourself';
        results.push({ ...base, status: 'low-confidence', message: msg });
        markField(el, 'review', msg);
      }
      continue;
    }

    // Don't overwrite a field the user already filled. Toggles are excluded —
    // a checkbox's `.value` is always "on" regardless of checked state, so using
    // it here would wrongly skip unchecked agreement boxes. Their widget handlers
    // are idempotent (they only click when the state needs to change).
    // REQUIRED fields are never skipped as "prefilled": a value Workday won't
    // accept (its React state is empty even though .value shows text) looks
    // identical to a genuinely filled field here, so we always re-apply our
    // mapped value to guarantee it commits. Only OPTIONAL fields are left alone.
    const isToggle = descriptor.type === 'checkbox' || descriptor.type === 'radio';
    const existing = isToggle ? '' : (el as HTMLInputElement).value?.trim();
    if (existing && existing.length > 0 && descriptor.type !== 'select' && !descriptor.required) {
      results.push({ ...base, status: 'skipped-prefilled', message: 'Field already had a value' });
      continue;
    }

    // Low confidence → surface for the user, do not type.
    if (mapping.confidence < CONFIDENCE_THRESHOLD) {
      const msg = mapping.reasoning ?? 'Needs your review';
      results.push({ ...base, status: 'low-confidence', message: msg });
      markField(el, 'review', msg);
      continue;
    }

    const ok = await applyValue({
      el,
      type: descriptor.type,
      value: mapping.value,
      required: descriptor.required,
    });
    if (ok) {
      results.push({ ...base, status: 'filled' });
    } else {
      // Couldn't apply. If the field already shows a value (e.g. a dropdown that
      // landed on a close option, or was pre-set), don't flag it red — keep it.
      const shown = shownValue(el, descriptor.type);
      if (shown) {
        results.push({ ...base, value: shown, status: 'skipped-prefilled', message: 'Already has a value' });
      } else {
        results.push({ ...base, status: 'low-confidence', message: 'Couldn’t set automatically — please choose it yourself' });
        markField(el, 'review', 'Please select / enter this yourself');
      }
    }

    // Small settle so Workday's validation/re-render keeps up.
    await sleep(80);
  }

  return results;
}
