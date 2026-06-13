/**
 * Wait for an element matching `selector` (or `predicate`) to appear, using a
 * MutationObserver so we react the instant Workday's lazy render finishes —
 * no fixed sleeps. Resolves null on timeout.
 */
export function waitForElement(
  selector: string,
  { timeout = 10_000, root = document }: { timeout?: number; root?: ParentNode } = {}
): Promise<Element | null> {
  return waitFor(() => root.querySelector(selector), { timeout });
}

export function waitFor<T>(
  probe: () => T | null | undefined,
  { timeout = 10_000 }: { timeout?: number } = {}
): Promise<T | null> {
  return new Promise((resolve) => {
    const immediate = probe();
    if (immediate) return resolve(immediate);

    let settled = false;
    const finish = (val: T | null) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearTimeout(timer);
      resolve(val);
    };

    const observer = new MutationObserver(() => {
      const val = probe();
      if (val) finish(val);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });

    const timer = setTimeout(() => finish(null), timeout);
  });
}

/** Small promise sleep for the few places a settle delay is genuinely needed. */
export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Wait until the DOM stops mutating for `quietMs` (Workday finished re-rendering
 * after a navigation/expand). Caps out at `timeout`.
 */
export function waitForSettle(quietMs = 600, timeout = 8000): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout>;
    const hardStop = setTimeout(() => {
      observer.disconnect();
      resolve();
    }, timeout);

    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        observer.disconnect();
        clearTimeout(hardStop);
        resolve();
      }, quietMs);
    };

    const observer = new MutationObserver(bump);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    bump();
  });
}
