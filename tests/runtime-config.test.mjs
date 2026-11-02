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

test('contract C-REFRESH-1: a refresh timeout beyond the browser timer limit stays the longest wait instead of expiring at once', () => {
  // Browsers fire timers with a delay above 2^31 - 1 ms immediately, failing every review refresh.
  assert.equal(sanitizeSettings({ refreshTimeoutMs: 3_000_000_000 }).refreshTimeoutMs, 2 ** 31 - 1);
  assert.equal(sanitizeSettings({ refreshTimeoutMs: 15000 }).refreshTimeoutMs, 15000);
});

test('contract C-SETTINGS-1: settings saved elsewhere reach subscribers sanitized, and other storage changes are ignored', async () => {
  const listeners = [];
  globalThis.chrome = { storage: { onChanged: { addListener: listener => listeners.push(listener) } } };
  const storageBundle = await build({
    entryPoints: ['src/core/storage.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
    define: {
      __DEFAULT_BACKEND_BASE_URL__: '"https://reviewgen.ovh"',
      __DEFAULT_BACKEND_BASE_URL_FALLBACKS__: '[]',
      __ALLOW_BACKEND_OVERRIDES__: 'true',
      __ENABLE_SUBMIT_ANALYTICS__: 'false'
    }
  });
  const { onSettingsChanged } = await import('data:text/javascript;base64,' + Buffer.from(storageBundle.outputFiles[0].text).toString('base64'));
  const received = [];
  onSettingsChanged(settings => received.push(settings));
  for (const listener of listeners) {
    listener({ 'babel-review-openrouter-key-v1': { newValue: 'sk-or-x' } }, 'local');
    listener({ 'babel.review.settings.v1': { newValue: { workflowMode: 'fast' } } }, 'sync');
    listener({ 'babel.review.settings.v1': { newValue: { workflowMode: 'fast', backendBaseUrl: ' https://other.test ' } } }, 'local');
  }
  assert.deepEqual(received, [{ backendBaseUrl: 'https://other.test', backendBaseUrlFallbacks: [], refreshTimeoutMs: 9000, workflowMode: 'fast' }]);
});

test('contract C-SETTINGS-1: saving settings returns exactly what was stored so the options form can show it', async () => {
  const stored = [];
  globalThis.chrome = { storage: { local: { set: async items => { stored.push(items); } } } };
  const storageBundle = await build({
    entryPoints: ['src/core/storage.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
    define: {
      __DEFAULT_BACKEND_BASE_URL__: '"https://reviewgen.ovh"',
      __DEFAULT_BACKEND_BASE_URL_FALLBACKS__: '[]',
      __ALLOW_BACKEND_OVERRIDES__: 'true',
      __ENABLE_SUBMIT_ANALYTICS__: 'false'
    }
  });
  const { saveSettings } = await import('data:text/javascript;base64,' + Buffer.from(storageBundle.outputFiles[0].text).toString('base64'));
  // A blank URL, blank fallback lines and an unset timeout are stored as defaults, not as typed.
  const saved = await saveSettings({ backendBaseUrl: ' ', backendBaseUrlFallbacks: ['', ' https://backup.test '], refreshTimeoutMs: 0, workflowMode: 'fast' });
  assert.deepEqual(saved, { backendBaseUrl: 'https://reviewgen.ovh', backendBaseUrlFallbacks: ['https://backup.test'], refreshTimeoutMs: 9000, workflowMode: 'fast' });
  assert.deepEqual(stored, [{ 'babel.review.settings.v1': saved }]);
});

test('contract C-BACKEND-2: server URLs without an http(s) scheme are not kept, since fetch would resolve them against the Babel page', () => {
  const settings = sanitizeSettings({
    backendBaseUrl: 'reviewgen.ovh',
    backendBaseUrlFallbacks: ['localhost:3001', ' https://backup.test/ ', 'api/review', 'ftp://files.test', 'http://127.0.0.1:3001']
  });
  assert.equal(settings.backendBaseUrl, 'https://reviewgen.ovh');
  assert.deepEqual(settings.backendBaseUrlFallbacks, ['https://backup.test/', 'http://127.0.0.1:3001']);
  assert.equal(sanitizeSettings({ backendBaseUrl: ' http://localhost:3001/ ' }).backendBaseUrl, 'http://localhost:3001/');
});
