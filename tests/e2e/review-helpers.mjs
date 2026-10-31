import { expect } from '@nominy/babel-extension-e2e/test';

export const MAGIC = '#babel-review-magic-button';
export const WORKSPACE = '.br-overlay-dialog';
export const FEEDBACK = 'textarea[placeholder="Provide specific feedback..."]';
export const CATEGORY_PREFIX = {
  'Word Accuracy': 'wordAccuracy',
  'Timestamp Accuracy': 'timestampAccuracy',
  'Punctuation & Formatting': 'punctuationFormatting',
  'Tags & Emphasis': 'tagsEmphasis',
  Segmentation: 'segmentation',
};

export async function configureReview(page, babel, workflowMode = 'fast', overrides = {}) {
  await babel.setExtensionSettings('review', {
    workflowMode,
    backendBaseUrl: babel.apiURL,
    backendBaseUrlFallbacks: [],
    refreshTimeoutMs: 4000,
  });
  await babel.reset('review', overrides);
  const url = new URL(page.url());
  url.searchParams.set('displayFeedback', 'true');
  await page.goto(url.href);
  await expect(page.getByText('L1 Feedback Form', { exact: true })).toBeVisible();
  await expect(page.locator(FEEDBACK)).toHaveCount(5);
  await expect(page.locator(MAGIC)).toBeEnabled();
  const keySettings = await babel.options('review');
  await keySettings.getByRole('textbox', { name: 'OpenRouter API key' }).fill('sk-or-review-browser-fixture');
  await keySettings.getByRole('button', { name: 'Save key', exact: true }).click();
  await expect(keySettings.getByText('Saved key ending ture.', { exact: false })).toBeVisible();
  await keySettings.close();
  await expect(page.getByRole('button', { name: 'OpenRouter', exact: true })).toHaveCount(0);
}

export function categoryCard(page, category) {
  const prefix = CATEGORY_PREFIX[category];
  expect(prefix, `Supported native feedback category: ${category}`).toBeTruthy();
  return page.locator(`#${prefix}-1`).locator(
    'xpath=ancestor::div[.//textarea[@placeholder="Provide specific feedback..."]][1]',
  );
}

export async function backendResponse(page, pathname, action, method = 'POST') {
  const pending = page.waitForResponse((response) =>
    new URL(response.url()).pathname === pathname && response.request().method() === method,
  );
  await action();
  const response = await pending;
  expect(response.ok(), `${method} ${pathname}: ${response.status()}`).toBe(true);
  return { body: await response.json(), request: response.request().postDataJSON() };
}

export async function expectDeliveredFeedback(page, feedback) {
  expect(Array.isArray(feedback)).toBe(true);
  expect(new Set(feedback.map((entry) => entry.category))).toEqual(new Set(Object.keys(CATEGORY_PREFIX)));
  for (const entry of feedback) {
    expect(typeof entry.note).toBe('string');
    expect(entry.note.trim()).not.toBe('');
    await expect(categoryCard(page, entry.category).locator(FEEDBACK)).toHaveValue(entry.note.slice(0, 500));
  }
}

export async function generateFast(page) {
  return backendResponse(page, '/api/review/generate', () => page.locator(MAGIC).click());
}
