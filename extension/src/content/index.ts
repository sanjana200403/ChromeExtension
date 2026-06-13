import type { Message } from '@/core/types';
import { startSession, stopSession, resumeSessionIfActive, isSessionActive } from './session';
import { submitApplication } from './navigator';
import { detectStep } from './workday/steps';

/**
 * Content-script entry point. Injected on *.myworkdayjobs.com.
 *
 * It runs a persistent autofill SESSION: once started, it auto-fills each step as
 * it appears (the popup does NOT need to stay open). When the user clicks Workday's
 * "Save and Continue", this script reloads on the new step and resumes filling.
 */

chrome.runtime.onMessage.addListener((msg: Message, _sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case 'GET_STATE': {
        sendResponse({ step: detectStep(), sessionActive: isSessionActive() });
        break;
      }
      case 'START_AUTOFILL': {
        await startSession(msg.resume, msg.autoAdvance);
        sendResponse({ ok: true });
        break;
      }
      case 'STOP_AUTOFILL': {
        await stopSession();
        sendResponse({ ok: true });
        break;
      }
      case 'CONFIRM_SUBMIT': {
        const ok = await submitApplication();
        sendResponse({ ok });
        break;
      }
      default:
        sendResponse({ error: `Unknown message ${(msg as Message).type}` });
    }
  })().catch((err) => {
    console.error('[content] handler error', err);
    sendResponse({ error: String(err) });
  });
  return true; // async response
});

// If a session was active before this step navigated, pick up where we left off.
void resumeSessionIfActive();

console.debug('[AI Workday Autofill] content script ready on', location.host);
