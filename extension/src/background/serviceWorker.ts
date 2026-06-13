import type {
  Message,
  ParseResumeResponse,
  MapFieldsResponse,
  FieldMapping,
} from '@/core/types';
import { BACKEND_URL } from '@/core/types';
import { normalizeResume } from '@/core/parser/normalize';

/**
 * Service worker = the orchestration layer. It is the ONLY part that talks to the
 * backend AI proxy, so the rest of the extension never deals with network/keys.
 * It also relays popup → content-script progress messages.
 */

async function callBackend<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BACKEND_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error ?? `Backend ${path} failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

chrome.runtime.onMessage.addListener((msg: Message, _sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case 'PARSE_RESUME': {
        try {
          const { resume } = await callBackend<{ resume: any }>('/parse-resume', { text: msg.text });
          const normalized = normalizeResume(resume);
          await chrome.storage.local.set({ resume: normalized });
          sendResponse({ resume: normalized } satisfies ParseResumeResponse);
        } catch (err) {
          sendResponse({ error: String((err as Error).message) } satisfies ParseResumeResponse);
        }
        break;
      }

      case 'MAP_FIELDS': {
        try {
          const { mappings } = await callBackend<{ mappings: FieldMapping[] }>('/map-fields', {
            resume: msg.resume,
            fields: msg.fields,
          });
          sendResponse({ mappings } satisfies MapFieldsResponse);
        } catch (err) {
          sendResponse({ error: String((err as Error).message) } satisfies MapFieldsResponse);
        }
        break;
      }

      // Progress messages from the content script already reach the popup directly
      // (runtime.sendMessage broadcasts to all extension pages), so the SW just
      // acknowledges them — no rebroadcast, which would duplicate.
      case 'FILL_PROGRESS':
      case 'STEP_CHANGED':
      case 'AUTOFILL_DONE': {
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ error: `Service worker: unknown message ${(msg as Message).type}` });
    }
  })().catch((err) => {
    console.error('[sw] handler error', err);
    sendResponse({ error: String(err) });
  });
  return true; // async response
});

console.debug('[AI Workday Autofill] service worker ready');
