# End-to-end / debugging harness (Playwright)

Optional Selenium-equivalent for driving a real Workday page while debugging the
content script. Not required to run the extension.

## Setup

```bash
cd e2e
npm init -y
npm install -D @playwright/test
npx playwright install chromium
```

## Loading the extension under Playwright

Chrome extensions require a persistent context with the unpacked build:

```ts
import { chromium } from '@playwright/test';
import path from 'node:path';

const pathToExtension = path.resolve(__dirname, '../extension/dist');
const context = await chromium.launchPersistentContext('', {
  headless: false,
  args: [
    `--disable-extensions-except=${pathToExtension}`,
    `--load-extension=${pathToExtension}`,
  ],
});
const page = await context.newPage();
await page.goto('https://<company>.wd5.myworkdayjobs.com/...');
// Drive the page / observe content-script logs here.
```

Use this to:
- Reproduce step-detection edge cases on specific postings.
- Verify the native-setter fill against Workday's React state.
- Capture `data-automation-id` inventories per step to extend the heuristics table.

> Do not use this to submit real applications in bulk — it's for debugging the flow.
