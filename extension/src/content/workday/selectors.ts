import type { FieldDescriptor, FieldType } from '@/core/types';

/**
 * Workday exposes stable `data-automation-id` attributes on every widget. These
 * are far more durable than CSS classes (which are hashed and change often), so
 * our discovery prefers them, then falls back to ARIA / label text.
 *
 * We do NOT hardcode one giant selector list per posting — instead we discover
 * whatever fields are on the current step generically, then describe them so the
 * AI/heuristic mapper can decide what goes where. That's what satisfies the
 * "adapt to UI changes / no hardcoded selectors only" constraint.
 */

const FIELD_SELECTOR = [
  'input[data-automation-id]',
  'textarea[data-automation-id]',
  'select[data-automation-id]',
  'select',
  // Workday dropdowns come in several shapes across steps: a button that opens a
  // listbox, a combobox role, or the questionnaire "Select One" prompt button.
  'button[aria-haspopup="listbox"]',
  'button[aria-haspopup="menu"]',
  'button[aria-haspopup="dialog"]',
  '[role="combobox"]',
  '[data-automation-id] input',
  '[data-automation-id] textarea',
].join(',');

/** Resolve the human label for a control by walking Workday's known patterns. */
export function labelFor(el: Element): string {
  // 1. aria-label
  const aria = el.getAttribute('aria-label');
  if (aria) return aria.trim();

  // 2. aria-labelledby → referenced element text
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim();
    if (text) return text;
  }

  // 3. <label for=id>
  const id = el.getAttribute('id');
  if (id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (lbl?.textContent) return lbl.textContent.trim();
  }

  // 4. Closest field group → its label-ish descendant
  const group = el.closest('[data-automation-id]');
  const groupLabel = group?.querySelector('label, [id$="label"], legend');
  if (groupLabel?.textContent) return groupLabel.textContent.trim();

  // 5. Enclosing <fieldset><legend> — Workday labels date groups ("From"/"To")
  //    this way, with the legend as an ancestor of the input group.
  const legend = el.closest('fieldset')?.querySelector('legend');
  if (legend?.textContent) return legend.textContent.trim();

  // 6. formField-* container id (e.g. "formField-firstYearAttended") as a hint
  const formField = el.closest('[data-automation-id^="formField"]');
  const ffId = formField?.getAttribute('data-automation-id') ?? '';
  if (/firstYear|startDate|from/i.test(ffId)) return 'From';
  if (/lastYear|endDate|to\b/i.test(ffId)) return 'To';

  // 7. placeholder
  return (el.getAttribute('placeholder') ?? '').trim();
}

function detectType(el: Element): FieldType {
  if (el.tagName === 'TEXTAREA') return 'textarea';
  if (el.tagName === 'SELECT') return 'select';
  if (el.getAttribute('role') === 'combobox') return 'select';
  const popup = el.getAttribute('aria-haspopup');
  if (el.tagName === 'BUTTON' && (popup === 'listbox' || popup === 'menu' || popup === 'dialog')) {
    return 'select';
  }
  // Some Workday "Select One" prompt buttons only signal via their text/automation id.
  if (el.tagName === 'BUTTON') {
    const txt = (el.textContent ?? '').trim().toLowerCase();
    const auto = el.getAttribute('data-automation-id') ?? '';
    if (/^select one\b/.test(txt) || /selectinput|promptOption|selectWidget/i.test(auto)) return 'select';
  }
  if (el instanceof HTMLInputElement) {
    switch (el.type) {
      case 'email':
        return 'email';
      case 'tel':
        return 'tel';
      case 'radio':
        return 'radio';
      case 'checkbox':
        return 'checkbox';
      case 'file':
        return 'file';
      case 'date':
        return 'date';
      default: {
        const auto = el.getAttribute('data-automation-id') ?? '';
        if (/date|month|day|year/i.test(auto)) return 'date';
        return 'text';
      }
    }
  }
  return 'unknown';
}

function isRequired(el: Element): boolean {
  if (el.getAttribute('aria-required') === 'true') return true;
  if ((el as HTMLInputElement).required) return true;
  const group = el.closest('[data-automation-id]');
  return group?.querySelector('[aria-label*="required" i], abbr[title="required"]') != null;
}

/** Read currently-visible options for a dropdown without opening it permanently. */
export function readSelectOptions(button: Element): string[] {
  // Native <select>: options are right there in the DOM.
  if (button instanceof HTMLSelectElement) {
    return Array.from(button.options)
      .map((o) => o.textContent?.trim() ?? '')
      .filter((t) => t && !/^select( one)?\.?\.?\.?$/i.test(t));
  }
  // Workday renders the listbox in a popup keyed by aria-controls / aria-owns.
  const owns = button.getAttribute('aria-controls') ?? button.getAttribute('aria-owns');
  if (owns) {
    const list = document.getElementById(owns);
    if (list) {
      return Array.from(list.querySelectorAll('[role="option"]'))
        .map((o) => o.textContent?.trim() ?? '')
        .filter(Boolean);
    }
  }
  return [];
}

let fieldCounter = 0;

/**
 * Identify which section ("Work Experience" / "Education") a field sits in, by
 * scanning headings that appear before it in document order. This gives the
 * mapper the context it needs to tell two "From" / "To" date fields apart.
 */
function sectionFor(el: Element): string | undefined {
  const headings = Array.from(
    document.querySelectorAll<HTMLElement>('h2, h3, h4, [role="heading"]')
  ).filter((h) =>
    /work experience|employment|education|gender|self-identification|self identification|disclosure|veteran|disability|race|ethnic/i.test(
      h.textContent ?? ''
    )
  );
  let found: string | undefined;
  for (const h of headings) {
    // Heading comes before el in the document?
    if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) {
      found = (h.textContent ?? '').trim();
    } else {
      break;
    }
  }
  return found;
}

/**
 * Which repeated block (0-based) does this field belong to? Workday numbers
 * repeated entries "Work Experience 1/2/3" and "Education 1/2", so we count how
 * many numbered block headings of the right kind appear before the field.
 */
function blockIndexFor(el: Element, section?: string): number {
  const sec = (section ?? '').toLowerCase();
  const re = /education/.test(sec)
    ? /^education\s+\d+/i
    : /work experience|employment/.test(sec)
      ? /^work experience\s+\d+/i
      : null;
  if (!re) return 0;

  const headings = Array.from(
    document.querySelectorAll<HTMLElement>('h2, h3, h4, [role="heading"], label, legend')
  ).filter((h) => re.test((h.textContent ?? '').trim()));

  let idx = -1;
  for (const h of headings) {
    if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) idx++;
    else break;
  }
  return Math.max(0, idx);
}

/** Is this input one part of a Workday split date (Month / Day / Year spinner)? */
function isDatePartInput(el: Element): boolean {
  const auto = el.getAttribute('data-automation-id') ?? '';
  const aria = el.getAttribute('aria-label') ?? '';
  return /dateSection|datesection/.test(auto) || /^(month|day|year)$/i.test(aria.trim());
}

/**
 * Workday splits a date into separate Month/Day/Year spinner inputs grouped under
 * a role="group" labelled e.g. "From"/"To". Treat each group as ONE date field so
 * we fill numeric parts correctly instead of typing a month name into a spinner.
 */
function collectDateGroups(
  root: ParentNode,
  seen: Set<Element>
): { descriptor: FieldDescriptor; el: Element }[] {
  const out: { descriptor: FieldDescriptor; el: Element }[] = [];
  const groups = new Set<Element>();

  for (const input of Array.from(root.querySelectorAll('input'))) {
    if (!isDatePartInput(input)) continue;
    const group =
      input.closest('[role="group"]') ??
      input.closest('[data-automation-id^="dateInput" i]') ??
      input.parentElement?.parentElement ??
      null;
    if (!group || groups.has(group)) {
      seen.add(input);
      continue;
    }
    groups.add(group);

    // Mark every part input in this group as handled so the main loop skips them.
    group.querySelectorAll('input').forEach((p) => seen.add(p));

    // The "From" / "To" label lives in the enclosing <fieldset><legend>.
    const legendText = group.closest('fieldset')?.querySelector('legend')?.textContent?.trim();
    const label = legendText || group.getAttribute('aria-label')?.trim() || labelFor(group) || 'Date';
    const automationId = group.getAttribute('data-automation-id') ?? `date-${++fieldCounter}`;
    const groupSection = sectionFor(group);
    out.push({
      descriptor: {
        fieldId: automationId,
        label,
        type: 'date',
        required: isRequired(group),
        section: groupSection,
        blockIndex: blockIndexFor(group, groupSection),
      },
      el: group,
    });
  }
  return out;
}

/** The human label of a single radio button (e.g. "Yes" / "No"). */
function radioLabel(r: Element): string {
  const id = r.getAttribute('id');
  return (
    r.getAttribute('aria-label') ||
    (id ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent ?? '' : '') ||
    r.closest('label')?.textContent ||
    r.parentElement?.textContent ||
    r.textContent ||
    ''
  ).trim();
}

/**
 * Workday renders Yes/No (and multi-choice) questions as a group of
 * <div role="radio"> (or <input type="radio">) under a radiogroup / formField /
 * fieldset. The generic FIELD_SELECTOR misses the role="radio" divs entirely, so
 * we collect each GROUP as ONE 'radio' field — label = the question, options = the
 * choice labels — and mark its buttons seen so the main loop skips them.
 */
function collectRadioGroups(
  root: ParentNode,
  seen: Set<Element>
): { descriptor: FieldDescriptor; el: Element }[] {
  const out: { descriptor: FieldDescriptor; el: Element }[] = [];
  const groups = new Set<Element>();

  const radios = Array.from(
    root.querySelectorAll<HTMLElement>('[role="radio"], input[type="radio"]')
  );
  for (const radio of radios) {
    if (seen.has(radio)) continue;
    const group =
      radio.closest('[role="radiogroup"]') ??
      radio.closest('[data-automation-id^="formField"]') ??
      radio.closest('fieldset') ??
      radio.parentElement;
    if (!group || groups.has(group)) {
      seen.add(radio);
      continue;
    }
    groups.add(group);

    const groupRadios = Array.from(
      group.querySelectorAll<HTMLElement>('[role="radio"], input[type="radio"]')
    );
    groupRadios.forEach((r) => seen.add(r));

    const options = groupRadios.map(radioLabel).filter(Boolean);
    const label = labelFor(group) || radioLabel(radio);
    if (!label || options.length === 0) continue;

    const automationId = group.getAttribute('data-automation-id') || `radio-${++fieldCounter}`;
    const section = sectionFor(group);
    out.push({
      descriptor: {
        fieldId: automationId,
        label,
        type: 'radio',
        required: isRequired(group),
        options,
        section,
        blockIndex: blockIndexFor(group, section),
      },
      el: group,
    });
  }
  return out;
}

/** Discover every fillable field on the current step and describe it. */
export function discoverFields(root: ParentNode = document): {
  descriptor: FieldDescriptor;
  el: Element;
}[] {
  const seen = new Set<Element>();
  const out: { descriptor: FieldDescriptor; el: Element }[] = [];

  // Date groups first, so their part-inputs get marked seen and skipped below.
  out.push(...collectDateGroups(root, seen));
  // Radio groups next — collect role="radio" divs the FIELD_SELECTOR can't see.
  out.push(...collectRadioGroups(root, seen));

  for (const el of Array.from(root.querySelectorAll(FIELD_SELECTOR))) {
    if (seen.has(el)) continue;
    seen.add(el);

    // Skip hidden / disabled controls.
    const htmlEl = el as HTMLElement;
    if (htmlEl.offsetParent === null && htmlEl.getClientRects().length === 0) continue;
    if ((el as HTMLInputElement).disabled) continue;

    let type = detectType(el);
    const label = labelFor(el);
    if (!label && type !== 'file') continue; // unlabeled & not a file input → can't map safely

    // Several Workday fields render as a text input but are really dropdowns —
    // treat them as selects so we pick an option instead of typing raw text.
    if (
      type === 'text' &&
      /country phone code|country code|phone code|dialing code|^country\b|how did you hear|self-identification|self identification|gender|device type|phone type|legally authorized|authorized to work|sponsorship|employer support|work permit/i.test(
        label
      )
    ) {
      type = 'select';
    }

    const automationId = el.getAttribute('data-automation-id') ?? '';
    const fieldId = automationId || `field-${++fieldCounter}`;
    const currentValue = (el as HTMLInputElement).value || undefined;

    const fieldSection = sectionFor(el);
    const descriptor: FieldDescriptor = {
      fieldId,
      label,
      type,
      required: isRequired(el),
      currentValue,
      hint: (el.getAttribute('placeholder') ?? undefined) || undefined,
      options: type === 'select' ? readSelectOptions(el) : undefined,
      section: fieldSection,
      blockIndex: blockIndexFor(el, fieldSection),
    };
    out.push({ descriptor, el });
  }
  return out;
}

/** Locate the primary "Next / Continue / Save and Continue" button on the step. */
export function findNextButton(): HTMLElement | null {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('button, [role="button"], a[role="button"]')
  );
  const re = /save and continue|continue|next|review|submit/i;
  // Prefer Workday's bottom-bar primary action.
  const byAuto = candidates.find((b) =>
    /wd-(SubmitButton|button)|bottom-bar/i.test(b.getAttribute('data-automation-id') ?? '')
  );
  if (byAuto && re.test(byAuto.textContent ?? '')) return byAuto;
  return candidates.find((b) => re.test(b.textContent ?? '') && !(b as HTMLButtonElement).disabled) ?? null;
}
