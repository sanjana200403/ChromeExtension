import type { FillResult } from '@/core/types';

/**
 * On-page visual indicators. A Chrome popup closes the instant the user clicks
 * into the page, so we surface live status ON the page: a persistent panel that
 * shows what's filling / filled / needs-you, plus outlines on fields the user
 * must handle. All of this stays visible regardless of the popup.
 */

const MARK_ATTR = 'data-aiwa-marked';
const PANEL_ID = 'aiwa-panel';

/* ───────────────────────────── field outlines ───────────────────────────── */

export function markField(el: Element, kind: 'review' | 'failed', message: string): void {
  const box = (el.closest('[data-automation-id]') as HTMLElement) ?? (el as HTMLElement);
  if (!box) return;
  box.style.outline = kind === 'failed' ? '2px solid #dc2626' : '2px solid #eab308';
  box.style.outlineOffset = '2px';
  box.style.borderRadius = '4px';
  box.setAttribute('title', `AI Autofill: ${message}`);
  box.setAttribute(MARK_ATTR, kind);
}

export function clearMarks(): void {
  document.querySelectorAll(`[${MARK_ATTR}]`).forEach((el) => {
    const h = el as HTMLElement;
    h.style.outline = '';
    h.style.outlineOffset = '';
    h.removeAttribute('title');
    h.removeAttribute(MARK_ATTR);
  });
}

/* ───────────────────────────── status panel ───────────────────────────── */

export type PanelState = 'working' | 'paused' | 'done';

const COLORS: Record<PanelState, string> = {
  working: '#2563eb',
  paused: '#ca8a04',
  done: '#16a34a',
};

const PILL: Record<FillResult['status'], { bg: string; fg: string; text: string }> = {
  filled: { bg: '#dcfce7', fg: '#166534', text: 'filled' },
  'skipped-prefilled': { bg: '#e0e7ff', fg: '#3730a3', text: 'kept' },
  'low-confidence': { bg: '#fef9c3', fg: '#854d0e', text: 'you' },
  failed: { bg: '#fee2e2', fg: '#991b1b', text: 'failed' },
};

function ensurePanel(): HTMLElement {
  let panel = document.getElementById(PANEL_ID);
  if (panel) return panel;
  panel = document.createElement('div');
  panel.id = PANEL_ID;
  panel.style.cssText = [
    'position:fixed', 'right:16px', 'bottom:16px', 'z-index:2147483647',
    'width:300px', 'max-height:60vh', 'display:flex', 'flex-direction:column',
    'background:#fff', 'color:#111', 'border-radius:10px', 'overflow:hidden',
    'box-shadow:0 8px 30px rgba(0,0,0,.25)', 'font:13px system-ui,sans-serif',
  ].join(';');
  document.body.appendChild(panel);
  return panel;
}

export function updatePanel(opts: {
  step: string;
  state: PanelState;
  message: string;
  results?: FillResult[];
}): void {
  const panel = ensurePanel();
  const color = COLORS[opts.state];
  const results = opts.results ?? [];
  const filled = results.filter((r) => r.status === 'filled').length;
  const kept = results.filter((r) => r.status === 'skipped-prefilled').length;
  const need = results.filter((r) => r.status === 'low-confidence' || r.status === 'failed').length;

  const spinner =
    opts.state === 'working'
      ? `<span style="display:inline-block;width:11px;height:11px;border:2px solid #ffffff80;border-top-color:#fff;border-radius:50%;animation:aiwaspin .7s linear infinite;margin-right:6px;vertical-align:-1px"></span>`
      : '';

  const rows = results
    .map((r) => {
      const p = PILL[r.status];
      const val = (r.value || '').replace(/</g, '&lt;');
      return `<div style="display:flex;align-items:center;gap:6px;padding:5px 10px;border-top:1px solid #f0f0f0">
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeAttr(r.label)}">${escapeHtml(r.label)}</span>
        <span style="color:#888;font-size:11px;max-width:90px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(val)}</span>
        <span style="background:${p.bg};color:${p.fg};font-size:10px;font-weight:700;padding:2px 6px;border-radius:999px">${p.text}</span>
      </div>`;
    })
    .join('');

  panel.innerHTML = `
    <style>@keyframes aiwaspin{to{transform:rotate(360deg)}}</style>
    <div style="background:${color};color:#fff;padding:10px 12px;font-weight:700;display:flex;justify-content:space-between;align-items:center">
      <span>AI Autofill · ${escapeHtml(opts.step)}</span>
      <span style="font-size:11px;font-weight:600;opacity:.9">${filled} filled · ${kept} kept · ${need} you</span>
    </div>
    <div style="padding:9px 12px;background:${color}14;color:#333;font-weight:600">${spinner}${escapeHtml(opts.message)}</div>
    <div style="overflow:auto">${rows}</div>
  `;
}

export function removePanel(): void {
  document.getElementById(PANEL_ID)?.remove();
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
}
function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;');
}
