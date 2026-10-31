import { test, expect } from '@nominy/babel-extension-e2e/test';
import { CATEGORY_PREFIX, configureReview, expectDeliveredFeedback, generateFast } from './review-helpers.mjs';

// Excluded by the shared runner unless it is started with --grader, which also builds the Grader addon.

test.describe('Review and Grader coinstalled lifecycle', () => {
  test.use({ scenario: 'review', extensions: ['review', 'grader'], reviewFlavor: 'dev' });

  test('Magic Review applies automatically prepared grades after feedback and native autosave persists both', async ({ page, babel }) => {
    await configureReview(page, babel);
    await expect(page.locator('#babel-review-grading-status')).toHaveText('Grading ready');
    const gradeResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/review/grade');
    const generated = await generateFast(page);
    const grades = await (await gradeResponse).json();
    await expectDeliveredFeedback(page, generated.body.llm.feedback);
    await expect(page.locator('#babel-review-grading-status')).toHaveText('Grades applied');
    for (const grade of grades.grades) await expect(page.locator(`#${CATEGORY_PREFIX[grade.category]}-${grade.score}`)).toHaveAttribute('aria-checked', 'true');
    const persisted = page.waitForResponse(response => response.url().includes('transcriptionFeedbackForm.saveDraft') &&
      response.request().postData()?.includes('Keep coinstalled review results.'));
    await page.getByPlaceholder('Additional feedback...', { exact: true }).fill('Keep coinstalled review results.');
    expect((await persisted).ok()).toBe(true);
    await page.reload();
    await expectDeliveredFeedback(page, generated.body.llm.feedback);
    for (const grade of grades.grades) await expect(page.locator(`#${CATEGORY_PREFIX[grade.category]}-${grade.score}`)).toHaveAttribute('aria-checked', 'true');
    expect((await babel.state()).submissions ?? []).toHaveLength(0);
  });

  test('closing a pending standalone grade cancels its request and reopening does not revive it', async ({ page, babel }) => {
    await configureReview(page, babel);
    await babel.control({ routes: { '/api/review/grade': { delayMs: 10000, times: 1 } } });
    await page.getByRole('button', { name: 'Grade review', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Babel Review Grader', exact: true });
    const requested = page.waitForRequest(request => new URL(request.url()).pathname === '/api/review/grade');
    await dialog.getByRole('button', { name: 'Generate grades', exact: true }).click();
    await requested;
    const cancelled = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname === '/api/review/grade');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await cancelled;
    await page.getByRole('button', { name: 'Grade review', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Apply grades', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('combobox')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Generate grades', exact: true })).toBeEnabled();
  });

  test('completed preview keeps manual overrides across close but clears on route changes', async ({ page, babel }) => {
    await configureReview(page, babel);
    await page.getByRole('button', { name: 'Grade review', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Babel Review Grader', exact: true });
    await dialog.getByRole('button', { name: 'Generate grades', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Apply grades', exact: true })).toBeEnabled();
    await dialog.getByRole('combobox', { name: 'Word Accuracy grade', exact: true }).selectOption('3');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Grade review', exact: true }).click();
    await expect(dialog.getByRole('combobox', { name: 'Word Accuracy grade', exact: true })).toHaveValue('3');
    await page.evaluate(() => { location.hash = 'review-grader-route-change'; });
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'Grade review', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Apply grades', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('combobox')).toHaveCount(0);
  });
});
