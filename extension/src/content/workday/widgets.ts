import { typeIntoField, realClick, typeWithKeyboard, setNativeValue } from '../dom/setNativeValue';
import { waitFor, sleep } from '../dom/waitForElement';
import type { FieldType } from '@/core/types';

/**
 * Each widget handler knows how to drive one kind of Workday control given a
 * target value. They return true on success, false if they couldn't apply it.
 */

async function fillText(el: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<boolean> {
  el.focus();
  // Set the text through the browser's NATIVE editing pipeline (execCommand
  // insertText) — genuine beforeinput/input events Workday commits to form state.
  let typed = false;
  try {
    el.select?.(); // select existing text so insertText replaces it
    typed = document.execCommand('insertText', false, value) && el.value === value;
  } catch {
    typed = false;
  }
  if (!typed) typeWithKeyboard(el, value); // keystroke fallback if execCommand no-op
  // ALWAYS run typeIntoField afterwards: it fires React's onChange (commit) AND a
  // full blur/focusout, which makes Workday RE-VALIDATE and clear the stale red
  // "required" error immediately. Without this, the value is accepted but the error
  // lingers until the user manually clicks the field.
  typeIntoField(el, value);
  return el.value.length > 0;
}

/** Native <select>: set the matching option and dispatch change. */
function fillNativeSelect(select: HTMLSelectElement, value: string): boolean {
  const options = Array.from(select.options);
  const match = options.find(
    (o) =>
      o.textContent?.trim().toLowerCase() === value.toLowerCase() ||
      o.value.toLowerCase() === value.toLowerCase()
  );
  if (!match) return false;
  select.value = match.value;
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
  return select.value === match.value;
}

/** Workday dropdown = a button (or searchable input) that opens a popup of options. */
async function fillSelect(button: HTMLElement, value: string, required = false): Promise<boolean> {
  if (button instanceof HTMLSelectElement) return fillNativeSelect(button, value);

  // `value` may be a "A|B|C" preference list — try each in order.
  const candidates = value.split('|').map((s) => s.trim()).filter(Boolean);

  realClick(button);
  const owns = button.getAttribute('aria-controls') ?? button.getAttribute('aria-owns');

  // The list often renders in a portal on <body>, so search the whole document
  // for the open listbox rather than only inside the button's container.
  const getListRoot = (): ParentNode => {
    if (owns) {
      const el = document.getElementById(owns);
      if (el) return el;
    }
    const lb = document.querySelector('[role="listbox"]:not([aria-hidden="true"])');
    if (lb) return lb;
    const exp = document.querySelector('[aria-expanded="true"][aria-controls]');
    const ctrl = exp?.getAttribute('aria-controls');
    if (ctrl) {
      const el = document.getElementById(ctrl);
      if (el) return el;
    }
    return document; // portal — fall back to document-wide option search
  };

  const isVisible = (el: Element) =>
    (el as HTMLElement).offsetParent !== null || el.getClientRects().length > 0;

  await waitFor(() => document.querySelector('[role="option"], [role="listbox"]'), { timeout: 1500 });
  await sleep(100);

  // Normalize option text for comparison: curly/smart apostrophes → straight,
  // collapse whitespace. Workday options like "I don't wish to answer" frequently
  // use a curly ' that an exact match would miss.
  const normTxt = (s: string) =>
    s.toLowerCase().replace(/[‘’ʼ`´]/g, "'").replace(/\s+/g, ' ').trim();

  // Poll for the matching option (filtering is async / virtualized). Prefer
  // semantic role="option" (safe across portals); fall back to scoped rows.
  const findOption = (): Element | undefined => {
    const root = getListRoot();
    let optionEls = Array.from(document.querySelectorAll('[role="option"]')).filter(
      (o) => isVisible(o) && (o.textContent ?? '').trim().length > 0
    );
    if (optionEls.length === 0 && root !== document) {
      optionEls = Array.from(root.querySelectorAll('[role="radio"], li, label')).filter(
        (o) => (o.textContent ?? '').trim().length > 0
      );
    }
    for (const c of candidates) {
      const lc = normTxt(c);
      const hit =
        optionEls.find((o) => normTxt(o.textContent ?? '') === lc) ??
        optionEls.find((o) => normTxt(o.textContent ?? '').includes(lc)) ??
        optionEls.find((o) => lc.includes(normTxt(o.textContent ?? '')) && normTxt(o.textContent ?? '').length > 2);
      if (hit) return hit;
    }
    return undefined;
  };

  // Workday's cascading "prompt" menus don't always use role="option" for their
  // category/leaf rows — they may be menuitem/treeitem or promptOption divs. Match
  // them all so we can read and navigate the menu.
  const OPTION_SEL =
    '[role="option"], [role="menuitem"], [role="treeitem"], [role="radio"], [data-automation-id="promptOption"], [data-automation-id*="promptOption" i], [data-automation-id*="menuItem" i]';
  const txt = (e: Element) => (e.textContent ?? '').trim();
  // Find the open dropdown popup. Prefer an explicit listbox/menu/dialog; otherwise
  // the container that holds the menu's Search box AND several short-text rows. Works
  // even when the rows carry NO ARIA role (plain <div>/<li> cascading menus).
  const getMenuScope = (): Element | null => {
    const box = Array.from(document.querySelectorAll('[role="listbox"], [role="menu"], [role="dialog"]')).find(
      (el) => isVisible(el) && el.getAttribute('aria-hidden') !== 'true' && el.querySelector(OPTION_SEL)
    );
    if (box) return box;
    const search = Array.from(document.querySelectorAll<HTMLInputElement>('input')).find(
      (i) => isVisible(i) && /search/i.test(i.getAttribute('placeholder') ?? '')
    );
    if (search) {
      let el: Element | null = search.parentElement;
      for (let up = 0; up < 8 && el; up++) {
        const rows = Array.from(el.querySelectorAll('*')).filter(
          (c) => isVisible(c) && txt(c).length > 0 && txt(c).length < 80
        );
        if (rows.length >= 4) return el;
        el = el.parentElement;
      }
    }
    const anyBox = Array.from(document.querySelectorAll('[role="listbox"], [role="menu"], [role="dialog"]')).find(
      (el) => isVisible(el) && el.getAttribute('aria-hidden') !== 'true'
    );
    return anyBox ?? null;
  };
  // Rows of the open menu: ARIA options if present, else role-less leaf-ish rows.
  const currentOptions = (): Element[] => {
    const scope = getMenuScope();
    const roled = Array.from((scope ?? document).querySelectorAll(OPTION_SEL)).filter(
      (o) => isVisible(o) && txt(o).length > 0
    );
    if (roled.length) return roled;
    if (!scope) return [];
    return Array.from(scope.querySelectorAll('li, a, button, div, span')).filter(
      (e) =>
        isVisible(e) &&
        txt(e).length > 0 &&
        txt(e).length < 80 &&
        e.tagName !== 'INPUT' &&
        e.querySelectorAll('*').length <= 3
    );
  };
  const popupOpen = (): boolean => getMenuScope() !== null;
  const matchesCandidate = (o: Element): boolean => {
    const t = normTxt(o.textContent ?? '');
    return candidates.some((c) => {
      const lc = normTxt(c);
      return t === lc || t.includes(lc) || (lc.includes(t) && t.length > 2);
    });
  };

  // Cascading menu (e.g. "How did you hear about us?"): the top level is only
  // CATEGORIES (Social Media, Job Board, …) and the real answer (LinkedIn) is a
  // leaf INSIDE one of them. Drill into the category our value belongs to, then
  // click the leaf. Only engaged when we recognise the value's category.
  // Pick the option that matches the highest-priority candidate first (LinkedIn
  // before Job Board), so a category that merely shares a candidate's name doesn't
  // win over the specific leaf we actually want.
  const pickByOrder = (opts: Element[]): Element | undefined => {
    for (const c of candidates) {
      const lc = normTxt(c);
      const hit =
        opts.find((o) => normTxt(o.textContent ?? '') === lc) ??
        opts.find((o) => normTxt(o.textContent ?? '').includes(lc));
      if (hit) return hit;
    }
    return undefined;
  };

  // Click a dropdown option by its EXACT visible text, regardless of the row's role
  // or automation-id. Some "How did you hear" menus render plain <div>/<li> rows that
  // match no ARIA selector (so currentOptions() finds nothing) — this still picks
  // them. Chooses the innermost matching leaf so we click the row, not a container.
  const clickByText = (texts: string[]): boolean => {
    for (const t of texts) {
      const target = normTxt(t);
      const matches = Array.from(
        document.querySelectorAll(
          '[role="option"],[role="radio"],[role="menuitem"],[role="treeitem"],li,a,button,label,div,span,p'
        )
      ).filter((e) => isVisible(e) && normTxt(e.textContent ?? '') === target);
      if (matches.length) {
        // Click the INNERMOST matching element (fewest descendants), but prefer its
        // option-row ancestor if there is one — Workday's selection handler is often
        // on the row, and a click on the inner text span can be ignored.
        matches.sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length);
        const inner = matches[0];
        const row =
          inner.closest(
            '[role="option"],[role="radio"],[role="menuitem"],[role="treeitem"],[data-automation-id*="promptOption" i],[data-automation-id*="menuItem" i],li'
          ) ?? inner;
        realClick(row);
        if (row !== inner) realClick(inner); // belt-and-suspenders: also hit the label
        return true;
      }
    }
    return false;
  };

  // Wait for the menu rows to actually render (they can be lazy/virtualized).
  const waitForOptions = async (): Promise<Element[]> => {
    let opts = currentOptions();
    for (let i = 0; i < 10 && opts.length === 0; i++) {
      await sleep(120);
      opts = currentOptions();
    }
    return opts;
  };

  async function pickFromCascade(catHint?: RegExp): Promise<boolean> {
    const opts0 = await waitForOptions();
    if (!opts0.length) return false;

    // Category trees differ per company (NVIDIA: "Social Media"; Netflix: "Job
    // Boards"/"Sourced"), so pick what to click at the top level generically:
    //  1. a category matching the value's known hint (LinkedIn → "Social Media"),
    //  2. else a row whose text overlaps a candidate ("Job Boards" ~ "Job Board"),
    //  3. else (required) the first row — so we can still drill to a valid leaf and
    //     satisfy the required field (the user verifies it at Review).
    const overlaps = (o: Element) => {
      const t = normTxt(o.textContent ?? '');
      return candidates.some((c) => {
        const lc = normTxt(c);
        return t === lc || t.includes(lc) || (lc.includes(t) && t.length > 2);
      });
    };
    const cat =
      (catHint ? opts0.find((o) => catHint.test(normTxt(o.textContent ?? ''))) : undefined) ??
      pickByOrder(opts0) ?? // candidate priority: "…Job Posting" before "Employee Referral"
      opts0.find(overlaps) ??
      (required ? opts0[0] : undefined);
    if (!cat) return false;

    realClick(cat);
    // Drill down: at each level, click the specific answer (LinkedIn) if present —
    // that's terminal. Otherwise (required) click the first row to drill/commit, and
    // keep going. Bounded so we never spin forever.
    let last: Element | null = cat;
    for (let i = 0; i < 12; i++) {
      await sleep(130);
      if (!popupOpen()) return true; // a selection committed and the menu closed
      const leafOpts = currentOptions().filter((o) => o !== last);
      if (!leafOpts.length) continue;
      const wanted = pickByOrder(leafOpts);
      if (wanted) {
        realClick(wanted); // the specific answer (e.g. LinkedIn) → done
        await sleep(180);
        return true;
      }
      if (!required) return false;
      realClick(leafOpts[0]); // drill/commit via the first row
      last = leafOpts[0];
    }
    return !popupOpen();
  }

  // 1) Cascading categories → leaf (only when the value maps to a known category).
  //    A typed search breaks these menus (the answer is a nested leaf), so when the
  //    value has a known category we navigate by clicking and NEVER fall back to
  //    typing — clear any stray text first, then drill in.
  // If clicking the trigger didn't open the menu, nudge it open via keyboard
  // (ArrowDown/Enter/Space) or by clicking its chevron icon — some Workday
  // "Select One" buttons ignore a plain click on the container.
  if (!popupOpen() && !currentOptions().length) {
    (button as HTMLElement).focus?.();
    for (const key of ['ArrowDown', 'Enter', ' ']) {
      button.dispatchEvent(
        new KeyboardEvent('keydown', { key, code: key === ' ' ? 'Space' : key, bubbles: true })
      );
      await sleep(130);
      if (popupOpen() || currentOptions().length) break;
    }
    if (!popupOpen() && !currentOptions().length) {
      const icon =
        button.querySelector('svg, [data-automation-id*="icon" i], [class*="chevron" i], [class*="arrow" i]') ??
        button;
      realClick(icon);
      await sleep(200);
    }
  }

  // Diagnostic: log what the dropdown looks like after we tried to open it, so a
  // console screenshot reveals whether it opened and what its option rows are.
  console.warn(
    '[AIFill dropdown]',
    JSON.stringify({
      value,
      opened: popupOpen(),
      optionCount: currentOptions().length,
      optionTexts: currentOptions()
        .slice(0, 8)
        .map((o) => (o.textContent ?? '').trim().slice(0, 25)),
    })
  );

  const catHint = categoryFor(candidates);
  if (catHint) {
    if (button instanceof HTMLInputElement && button.value) {
      setNativeValue(button, ''); // clear a leftover filter (no blur → menu stays open)
      realClick(button);
      await sleep(200);
    }

    // Strategy A — the menu's SEARCH box. Workday's search traverses the WHOLE tree,
    // so typing a candidate surfaces it even when it's nested under a category. Type
    // each candidate, click the row that matches, drilling once if it was a category.
    const getSearch = (): HTMLInputElement | null =>
      (button instanceof HTMLInputElement && isVisible(button) ? button : null) ??
      Array.from(document.querySelectorAll<HTMLInputElement>('input')).find(
        (i) => isVisible(i) && /search/i.test(i.getAttribute('placeholder') ?? '')
      ) ??
      null;
    const search = getSearch();
    if (search) {
      for (const cand of candidates.slice(0, 5)) {
        setNativeValue(search, '');
        await sleep(120);
        typeIntoField(search, cand);
        await sleep(420);
        const lc = normTxt(cand);
        const rows = currentOptions();
        const row =
          rows.find((r) => normTxt(r.textContent ?? '') === lc) ??
          rows.find((r) => normTxt(r.textContent ?? '').includes(lc));
        if (row) {
          realClick(row);
          await sleep(230);
          if (!popupOpen()) return true; // committed
          const leaf = currentOptions().find((o) => o !== row) ?? currentOptions()[0];
          if (leaf) {
            realClick(leaf); // drilled into a category → take a leaf
            await sleep(200);
            if (!popupOpen()) return true;
          }
        }
      }
      setNativeValue(search, ''); // clear the filter before falling back to navigation
      await sleep(200);
    }

    // Strategy B — FLAT list: click the answer directly by text (role-based OR plain
    // <div>/<li> rows). Poll while the menu renders.
    for (let i = 0; i < 8; i++) {
      if (clickByText(candidates)) {
        await sleep(220);
        if (!popupOpen()) {
          await sleep(60);
          return true; // committed (menu closed)
        }
        break; // still open → we likely hit a category; drill below
      }
      if (currentOptions().length) break;
      await sleep(120);
    }
    // Strategy C — cascade navigation (click category → leaf).
    const ok = await pickFromCascade(catHint);
    if (popupOpen()) closeDropdown(button);
    await sleep(80);
    return ok || !popupOpen();
  }

  // 2) Direct match against already-rendered options (no typing) — short lists,
  //    sidesteps punctuation (an apostrophe) breaking Workday's text filter.
  let optionEl = findOption();

  // 2b) Some Workday "Select One" dropdowns (Yes/No eligibility questions, etc.)
  //     render their rows as plain <div>/<li> that match no ARIA role, so findOption
  //     misses them. Click the answer by its exact visible text instead.
  if (!optionEl) {
    for (let i = 0; i < 6; i++) {
      if (clickByText(candidates)) {
        await sleep(200);
        if (!popupOpen()) {
          await sleep(60);
          return true;
        }
        break;
      }
      if (currentOptions().length) break; // role-based options exist → handled below
      await sleep(110);
    }
  }

  // 3) Long/virtualized lists (countries, states): type a PUNCTUATION-FREE query so
  //    the apostrophe doesn't filter the list down to nothing, then re-poll.
  if (!optionEl) {
    const root = getListRoot();
    const popup =
      root === document
        ? (document.querySelector('[role="listbox"]')?.parentElement ?? document)
        : ((root as Element).closest('[role="listbox"], [role="dialog"], [data-automation-id]') ?? root);
    const searchInput =
      (button instanceof HTMLInputElement ? button : null) ??
      (Array.from(
        (popup as ParentNode).querySelectorAll<HTMLInputElement>(
          'input[type="text"], input[type="search"], input[role="textbox"], input[placeholder*="search" i]'
        )
      ).find(isVisible) ?? null);
    if (searchInput && candidates[0]) {
      typeIntoField(searchInput, cleanQuery(candidates[0]));
    }
    for (let attempt = 0; attempt < 7 && !optionEl; attempt++) {
      optionEl = findOption();
      // After the search filters a long list (e.g. states → "Rajasthan"), the match
      // may be a role-less row that findOption misses — click it by text.
      if (!optionEl && clickByText(candidates)) {
        await sleep(200);
        if (!popupOpen()) return true;
      }
      if (!optionEl) await sleep(110);
    }
    // Required dropdown with no match → pick the first real option so the form can
    // advance (the user verifies everything at the Review step).
    if (!optionEl && required) {
      if (searchInput) typeIntoField(searchInput, ''); // clear any filter
      await sleep(120);
      optionEl = currentOptions()[0];
    }
  }

  if (!optionEl) {
    closeDropdown(button);
    return false;
  }
  realClick(optionEl);
  await sleep(150);

  // Generic two-level fallback: if the popup is still open with a fresh set of
  // options, pick a matching leaf (else the first).
  if (popupOpen()) {
    const opts = currentOptions().filter((o) => o !== optionEl);
    const leaf = opts.find(matchesCandidate) ?? opts[0];
    if (leaf) {
      realClick(leaf);
      await sleep(120);
    }
  }
  // Only force-close if STILL open (multi-select pickers stay open after a pick).
  // For a single-select the click already committed — Escape here can revert it.
  if (popupOpen()) closeDropdown(button);
  await sleep(80);
  return true;
}

/**
 * Map a value to the cascading-menu category that contains it, for "How did you
 * hear about us?"-style drill-downs (top level = categories, leaves = specifics).
 * Returns undefined when the value isn't a known source (so normal flat handling
 * is used instead).
 */
function categoryFor(candidates: string[]): RegExp | undefined {
  const HINTS: Array<[RegExp, RegExp]> = [
    [/linkedin|facebook|twitter|instagram|tiktok|youtube|social/, /social/],
    [/indeed|glassdoor|monster|ziprecruiter|dice|job ?board/, /job ?board/],
    [/company ?website|career ?site|careers? page|company ?site/, /website|company|career/],
    [/university|college|campus|career ?fair|school/, /university|school|campus|fair/],
    [/conference|event|meetup|webinar|trade ?show/, /event|conference/],
    [/association|professional ?org/, /association/],
    [/referral|current employee|friend|colleague/, /referral|employee|friend/],
  ];
  for (const c of candidates) {
    const lc = c.toLowerCase();
    for (const [leaf, cat] of HINTS) if (leaf.test(lc)) return cat;
  }
  return undefined;
}

/**
 * A search query safe for Workday's substring filter: drop the LEADING apostrophe
 * word(s) and punctuation, keeping the longest clean run. e.g.
 * "I don't wish to answer" → "wish to answer" (a real substring of the option text,
 * whereas "dont" would match nothing).
 */
function cleanQuery(s: string): string {
  const words = s.split(/\s+/);
  let best: string[] = [];
  let run: string[] = [];
  for (const w of words) {
    if (/['‘’]/.test(w)) {
      if (run.join(' ').length > best.join(' ').length) best = run;
      run = [];
    } else {
      run.push(w);
    }
  }
  if (run.join(' ').length > best.join(' ').length) best = run;
  return (best.length ? best.join(' ') : s).replace(/[^\w\s]/g, '').trim();
}

/** Close an open Workday dropdown/prompt (Escape, blur, then a neutral click). */
function closeDropdown(trigger: Element): void {
  const esc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true });
  trigger.dispatchEvent(esc);
  document.body.dispatchEvent(esc);
  (trigger as HTMLElement).blur?.();
  // A neutral mousedown elsewhere dismisses prompts that ignore Escape.
  document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
}

/**
 * Workday dates are role="spinbutton" inputs (Month/Day/Year) inside a group.
 * Some are year-only (Education "From"/"To" = YYYY). We extract whatever parts
 * the value provides and only set the spinner inputs that actually exist.
 */
async function fillDate(groupEl: Element, value: string): Promise<boolean> {
  let year = '';
  let month = '';
  let day = '';

  const ymd = value.match(/(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/); // YYYY-MM[-DD]
  const my = value.match(/(\d{1,2})\D+(\d{4})/); // MM/YYYY
  if (ymd) {
    year = ymd[1];
    month = ymd[2];
    day = ymd[3] ?? '';
  } else if (my) {
    month = my[1];
    year = my[2];
  } else {
    const yOnly = value.match(/(\d{4})/); // bare YYYY (Education year fields)
    if (yOnly) year = yOnly[1];
  }
  if (!year && !month) return false;

  // groupEl is the role="group" wrapping the spinner inputs.
  const group =
    (groupEl.closest('[role="group"]') as Element) ??
    groupEl.closest('[data-automation-id]') ??
    groupEl;

  let applied = false;
  const setPart = (re: RegExp, val: string) => {
    if (!val) return;
    const input = Array.from(group.querySelectorAll('input')).find((i) =>
      re.test((i.getAttribute('data-automation-id') ?? '') + ' ' + (i.getAttribute('aria-label') ?? ''))
    );
    if (input) {
      typeWithKeyboard(input, val); // spinner inputs need simulated keystrokes
      applied = true;
    }
  };
  if (month) setPart(/month/i, String(Number(month)).padStart(2, '0')); // numeric month, e.g. "02"
  if (day) setPart(/day/i, String(Number(day)).padStart(2, '0'));
  setPart(/year/i, year);
  return applied;
}

async function fillRadio(groupEl: Element, value: string): Promise<boolean> {
  const group = groupEl.closest('[role="radiogroup"], [data-automation-id]') ?? groupEl;
  const want = value.trim().toLowerCase();

  // Workday renders radios either as real <input type="radio"> OR as custom
  // <div role="radio"> elements — collect both.
  const radios = Array.from(
    group.querySelectorAll<HTMLElement>('input[type="radio"], [role="radio"]')
  );
  const labelOf = (radio: HTMLElement): string =>
    (
      radio.getAttribute('aria-label') ||
      (radio.id ? document.querySelector(`label[for="${radio.id}"]`)?.textContent : '') ||
      radio.closest('label')?.textContent ||
      radio.parentElement?.textContent || // custom radios show "Yes"/"No" in a sibling cell
      radio.textContent ||
      ''
    )
      .trim()
      .toLowerCase();
  const isOn = (radio: HTMLElement): boolean =>
    radio.getAttribute('aria-checked') === 'true' || (radio as HTMLInputElement).checked === true;

  // Exact match first, then a "starts with" (e.g. value "No" vs label "No, never")
  // — deliberately NOT a substring match ("know" contains "no").
  const match =
    radios.find((r) => labelOf(r) === want) ?? radios.find((r) => labelOf(r).startsWith(want));
  if (!match) return false;

  realClick(match);
  await sleep(60);
  if (isOn(match)) return true;
  // Some custom radios commit the selection on the wrapping label/cell.
  const proxy = match.closest('label') ?? match.parentElement;
  if (proxy && proxy !== match) realClick(proxy);
  await sleep(40);
  return isOn(match);
}

async function fillCheckbox(el: HTMLInputElement, value: string): Promise<boolean> {
  const want = /^(yes|true|on|checked|1)$/i.test(value.trim());
  if (el.checked !== want) realClick(el);
  return el.checked === want;
}

export interface FillArgs {
  el: Element;
  type: FieldType;
  value: string;
  required?: boolean;
}

/** Dispatch to the right widget handler. */
export async function applyValue({ el, type, value, required }: FillArgs): Promise<boolean> {
  if (!value) return false;
  try {
    switch (type) {
      case 'text':
      case 'email':
      case 'tel':
      case 'textarea':
        return fillText(el as HTMLInputElement, value);
      case 'select':
        return fillSelect(el as HTMLElement, value, required);
      case 'date':
        return fillDate(el, value);
      case 'radio':
        return fillRadio(el, value);
      case 'checkbox':
        return fillCheckbox(el as HTMLInputElement, value);
      default:
        return false;
    }
  } catch (err) {
    console.warn('[widgets] failed to apply value', { type, value, err });
    return false;
  }
}

/** Programmatically attach a File to a Workday file input (resume upload). */
export function attachFile(input: HTMLInputElement, file: File): boolean {
  try {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  } catch (err) {
    console.warn('[widgets] file attach failed', err);
    return false;
  }
}
