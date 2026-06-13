import type { Message } from '@/core/types';

/** Send a message to the service worker and await its response. */
export function sendToBackground<T = unknown>(message: Message): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

/** Send a message to the content script in a specific tab. */
export function sendToTab<T = unknown>(tabId: number, message: Message): Promise<T> {
  return chrome.tabs.sendMessage(tabId, message) as Promise<T>;
}

/** Get the active tab (the Workday application the user is looking at). */
export async function getActiveTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/**
 * Make sure the content script is actually running in `tabId`. After the
 * extension is reloaded/updated, tabs opened earlier no longer have it — this
 * pings, and if there's no listener, programmatically injects it so the user
 * never has to manually reload the Workday tab.
 */
export async function ensureContentScript(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'GET_STATE' });
    return; // already present and responding
  } catch {
    const manifest = chrome.runtime.getManifest();
    const files = manifest.content_scripts?.[0]?.js ?? [];
    if (files.length === 0) throw new Error('No content script declared in manifest.');
    await chrome.scripting.executeScript({ target: { tabId }, files });
    // Give the freshly-injected script a moment to register its listener.
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** Register a typed listener. Return a value (or Promise) to respond. */
export function onMessage(
  handler: (msg: Message, sender: chrome.runtime.MessageSender) => unknown | Promise<unknown>
): void {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    Promise.resolve(handler(msg as Message, sender)).then(sendResponse).catch((err) => {
      console.error('[messaging] handler error', err);
      sendResponse({ error: String(err) });
    });
    return true; // keep the channel open for the async response
  });
}
