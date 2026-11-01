import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundled = await build({ entryPoints: ['src/ui/styles.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { ensureReviewUiStyles } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));

test('the settings header reserves its status line while there is no status to show', () => {
  // Since 0.3.28 the idle status is empty; collapsing it made the header shorter than Helper's and
  // Gold's and shifted the page down when "Saved." appeared.
  const appended = [];
  const oldDocument = globalThis.document;
  globalThis.document = {
    getElementById: () => null,
    createElement: () => ({}),
    documentElement: { appendChild: style => appended.push(style) }
  };
  try {
    ensureReviewUiStyles();
  } finally {
    globalThis.document = oldDocument;
  }
  const review = appended.find(style => style.id === 'babel-review-react-ui-style');
  assert.ok(review, 'Review styles are installed');
  assert.match(review.textContent, /\.bui-settings-shell \.br-header-status:empty::before \{ content: "\\00a0"; \}/);
});
