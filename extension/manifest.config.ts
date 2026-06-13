import { defineManifest } from '@crxjs/vite-plugin';

export default defineManifest({
  manifest_version: 3,
  name: 'AI Workday Autofill',
  version: '1.0.0',
  description: 'AI-powered autofill for Workday job applications. Upload a resume, review, and confirm.',
  permissions: ['storage', 'activeTab', 'scripting'],
  host_permissions: [
    'https://*.myworkdayjobs.com/*',
    'http://localhost:8787/*',
  ],
  action: {
    default_popup: 'src/popup/popup.html',
    default_title: 'AI Workday Autofill',
  },
  background: {
    service_worker: 'src/background/serviceWorker.ts',
    type: 'module',
  },
  content_scripts: [
    {
      matches: ['https://*.myworkdayjobs.com/*'],
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
    },
  ],
  // pdf.js worker is loaded from the bundle at runtime.
  web_accessible_resources: [
    {
      resources: ['assets/*'],
      matches: ['https://*.myworkdayjobs.com/*'],
    },
  ],
});
