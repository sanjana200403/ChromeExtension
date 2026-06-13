import { useEffect, useRef, useState } from 'react';
import type { FillResult, Message, ResumeData, WorkdayStep } from '@/core/types';
import { getActiveTab, sendToTab, ensureContentScript } from '@/lib/messaging';
import { ResumeUpload } from './components/ResumeUpload';
import { DataReview } from './components/DataReview';
import { ProgressView } from './components/ProgressView';

type Phase = 'upload' | 'review-data' | 'running' | 'at-review' | 'submitted';

const WORKDAY_RE = /myworkdayjobs\.com/i;

export function App() {
  const [phase, setPhase] = useState<Phase>('upload');
  const [resume, setResume] = useState<ResumeData | null>(null);
  const [results, setResults] = useState<FillResult[]>([]);
  const [step, setStep] = useState<WorkdayStep>('unknown');
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState('');
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [onWorkday, setOnWorkday] = useState(false);
  const tabId = useRef<number | undefined>(undefined);

  // Load any previously-parsed resume + detect Workday tab + restore live session.
  useEffect(() => {
    chrome.storage.local.get(['resume', 'autofillActive']).then((s) => {
      if (s.resume) {
        setResume(s.resume as ResumeData);
        setPhase(s.autofillActive ? 'running' : 'review-data');
      }
    });
    getActiveTab().then(async (tab) => {
      tabId.current = tab?.id;
      const isWd = Boolean(tab?.url && WORKDAY_RE.test(tab.url));
      setOnWorkday(isWd);
      if (isWd && tab?.id) {
        // Ensure the content script is present (injects it if the extension was
        // reloaded after the tab opened), then read live step/session state.
        try {
          await ensureContentScript(tab.id);
          const state = await sendToTab<{ step: WorkdayStep; sessionActive: boolean }>(tab.id, {
            type: 'GET_STATE',
          });
          if (state?.step) setStep(state.step);
          if (state?.sessionActive) setPhase('running');
        } catch {
          /* content script not ready yet */
        }
      }
    });
  }, []);

  // Live progress from the content script.
  useEffect(() => {
    const listener = (msg: Message) => {
      if (msg.type === 'STEP_CHANGED') {
        setStep(msg.step);
        setPaused(false);
        setResults([]); // fresh list for the new step
      }
      if (msg.type === 'FILL_PROGRESS') {
        setStep(msg.step);
        setResults((prev) => mergeResults(prev, msg.results));
      }
      if (msg.type === 'STEP_PAUSED') {
        setStep(msg.step);
        setPaused(true);
      }
      if (msg.type === 'AUTOFILL_DONE') {
        setPaused(false);
        setPhase(msg.atReview ? 'at-review' : 'review-data');
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  async function startAutofill() {
    setError('');
    if (!resume) return;
    if (!tabId.current || !onWorkday) {
      setError('Open a Workday application tab first, then reopen this popup.');
      return;
    }
    setResults([]);
    setPaused(false);
    setPhase('running');
    try {
      await ensureContentScript(tabId.current);
      await sendToTab(tabId.current, { type: 'START_AUTOFILL', resume, autoAdvance });
    } catch (err) {
      setError(`Could not reach the page. Reload the Workday tab and try again. (${err})`);
      setPhase('review-data');
    }
  }

  async function stopAutofill() {
    if (tabId.current) await sendToTab(tabId.current, { type: 'STOP_AUTOFILL' }).catch(() => {});
    setPhase('review-data');
    setPaused(false);
  }

  async function confirmSubmit() {
    if (!tabId.current) return;
    const res = await sendToTab<{ ok: boolean }>(tabId.current, { type: 'CONFIRM_SUBMIT' });
    if (res?.ok) setPhase('submitted');
    else setError('Submit button not found or disabled. Please review the page.');
  }

  function reset() {
    chrome.storage.local.remove(['resume', 'autofillActive']);
    setResume(null);
    setResults([]);
    setPhase('upload');
  }

  const needsReview = results.filter((r) => r.status === 'low-confidence' || r.status === 'failed');

  return (
    <div className="app">
      <h1>AI Workday Autofill</h1>
      <p className="sub">Upload → review → autofill → confirm. Nothing submits without you.</p>

      {error && <div className="error">{error}</div>}
      {!onWorkday && phase !== 'upload' && (
        <div className="muted" style={{ marginBottom: 10 }}>
          ⚠️ This tab isn’t a Workday application. Open one to enable autofill.
        </div>
      )}

      {phase === 'upload' && (
        <ResumeUpload
          onParsed={(r) => {
            setResume(r);
            setPhase('review-data');
          }}
        />
      )}

      {resume && phase !== 'upload' && <DataReview resume={resume} />}

      {(phase === 'running' || phase === 'at-review' || phase === 'submitted') && (
        <ProgressView currentStep={step} results={results} />
      )}

      {/* Action buttons by phase */}
      {phase === 'review-data' && (
        <>
          <label className="toggle">
            <input
              type="checkbox"
              checked={autoAdvance}
              onChange={(e) => setAutoAdvance(e.target.checked)}
            />
            Auto-advance steps I don’t need to touch
          </label>
          <button className="btn" onClick={startAutofill} disabled={!onWorkday}>
            Start autofill
          </button>
          <button className="btn secondary" style={{ marginTop: 8 }} onClick={reset}>
            Upload a different resume
          </button>
        </>
      )}

      {phase === 'running' && (
        <>
          {paused ? (
            <div className="error" style={{ background: '#fef9c3', color: '#854d0e' }}>
              {needsReview.length > 0
                ? `${needsReview.length} field(s) on this step need you (highlighted “review” below).`
                : 'This step needs your input.'}{' '}
              Fill them on the page, then click Workday’s <b>Save and Continue</b> — the next step
              fills automatically.
            </div>
          ) : (
            <button className="btn" disabled style={{ marginBottom: 8 }}>
              <span className="spinner" /> Filling this step…
            </button>
          )}
          <p className="muted">
            Autofill is running across steps. You can close this popup; it keeps working.
          </p>
          <button className="btn danger" onClick={stopAutofill}>
            Stop autofill
          </button>
        </>
      )}

      {phase === 'at-review' && (
        <>
          {needsReview.length > 0 && (
            <div className="error">
              {needsReview.length} field(s) needed your attention earlier. Double-check the page
              before submitting.
            </div>
          )}
          <p className="muted">
            You’re on Workday’s Review step. Confirm everything in the page is correct, then submit.
          </p>
          <button className="btn success" onClick={confirmSubmit}>
            Confirm &amp; submit application
          </button>
          <button className="btn secondary" style={{ marginTop: 8 }} onClick={() => setPhase('review-data')}>
            Back
          </button>
        </>
      )}

      {phase === 'submitted' && (
        <div className="card">
          ✅ Application submitted. Good luck!
          <button className="btn secondary" style={{ marginTop: 10 }} onClick={reset}>
            Start over
          </button>
        </div>
      )}
    </div>
  );
}

/** Merge new results into existing by fieldId, newest wins. */
function mergeResults(prev: FillResult[], next: FillResult[]): FillResult[] {
  const map = new Map(prev.map((r) => [r.fieldId, r]));
  for (const r of next) map.set(r.fieldId, r);
  return Array.from(map.values());
}
