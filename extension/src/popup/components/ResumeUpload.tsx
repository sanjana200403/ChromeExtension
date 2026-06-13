import { useRef, useState } from 'react';
import { extractResumeText } from '@/core/parser/extractText';
import { sendToBackground } from '@/lib/messaging';
import type { ParseResumeResponse, ResumeData } from '@/core/types';

export function ResumeUpload({ onParsed }: { onParsed: (r: ResumeData, file: File) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [busy, setBusy] = useState(false);

  async function handleFile(file: File) {
    setError('');
    setBusy(true);
    try {
      setStatus('Reading file…');
      const text = await extractResumeText(file);
      if (text.trim().length < 30) throw new Error('Could not read text from this file.');

      setStatus('Asking AI to structure your resume…');
      const res = await sendToBackground<ParseResumeResponse>({ type: 'PARSE_RESUME', text });
      if (res.error || !res.resume) throw new Error(res.error ?? 'Parsing failed');

      onParsed(res.resume, file);
    } catch (err) {
      setError(String((err as Error).message));
    } finally {
      setBusy(false);
      setStatus('');
    }
  }

  return (
    <div className="card">
      {error && <div className="error">{error}</div>}
      <div
        className="dropzone"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files[0];
          if (f) handleFile(f);
        }}
      >
        {busy ? status || 'Working…' : 'Drop your resume here, or click to choose (PDF / DOCX)'}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.docx"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFile(f);
        }}
      />
    </div>
  );
}
