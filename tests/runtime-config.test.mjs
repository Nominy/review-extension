import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundled = await build({
  entryPoints: ['src/core/runtime-config.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
  define: {
    __DEFAULT_BACKEND_BASE_URL__: '"https://reviewgen.ovh"',
    __DEFAULT_BACKEND_BASE_URL_FALLBACKS__: '[]',
    __ALLOW_BACKEND_OVERRIDES__: 'true',
    __ENABLE_SUBMIT_ANALYTICS__: 'false'
  }
});
const { sanitizeSettings } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));

test('a refresh timeout beyond the browser timer limit stays the longest wait instead of expiring at once', () => {
  // Browsers fire timers with a delay above 2^31 - 1 ms immediately, failing every review refresh.
  assert.equal(sanitizeSettings({ refreshTimeoutMs: 3_000_000_000 }).refreshTimeoutMs, 2 ** 31 - 1);
  assert.equal(sanitizeSettings({ refreshTimeoutMs: 15000 }).refreshTimeoutMs, 15000);
});
