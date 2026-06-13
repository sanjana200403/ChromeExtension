import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import mammoth from 'mammoth';

// pdf.js needs a worker; Vite gives us a URL to the bundled worker file.
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** Extract raw text from a PDF file. */
async function extractPdf(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const doc = await pdfjs.getDocument({ data: buffer }).promise;
  const parts: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const line = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ');
    parts.push(line);
  }
  return parts.join('\n');
}

/** Extract raw text from a DOCX file. */
async function extractDocx(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const { value } = await mammoth.extractRawText({ arrayBuffer: buffer });
  return value;
}

/**
 * Extract plain text from an uploaded resume.
 * Supports PDF and DOCX; throws on anything else.
 */
export async function extractResumeText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    return extractPdf(file);
  }
  if (
    name.endsWith('.docx') ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return extractDocx(file);
  }
  throw new Error('Unsupported file type. Please upload a PDF or DOCX resume.');
}
