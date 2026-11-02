import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { createManifest } from '../scripts/build-config.mjs';

const HELPER_ID = 'dldjgploldmldipplklepcpjdjhehald';
const HELPER_DEV_ID = 'afpcopjodphibggidgicpjnkgnfhhemi';
const SETTINGS_KEY = 'babel.review.settings.v1';
const API_KEY = 'sk-or-secret-value-1234';
const MODEL = 'custom/private-model';

async function importBundle(entry, allowOverrides) {
  const bundled = await build({
    entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node',
    define: {
      __DEFAULT_BACKEND_BASE_URL__: '"https://reviewgen.ovh"',
      __DEFAULT_BACKEND_BASE_URL_FALLBACKS__: '[]',
      __ALLOW_BACKEND_OVERRIDES__: String(allowOverrides),
      __ENABLE_SUBMIT_ANALYTICS__: 'false'
    }
  });
  return import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
}

/** Loads the real background worker against an in-memory chrome and returns a way to message it. */
async function startBackground(allowOverrides) {
  const fake = { store: {}, listener: null, optionsOpened: 0 };
  fake.chrome = {
    runtime: {
      getManifest: () => ({ version: '9.8.7' }),
      openOptionsPage: async () => { fake.optionsOpened += 1; },
      onMessageExternal: { addListener: listener => { fake.listener = listener; } }
    },
    storage: { local: {
      get: async key => (key in fake.store ? { [key]: structuredClone(fake.store[key]) } : {}),
      set: async items => { Object.assign(fake.store, structuredClone(items)); }
    } }
  };
  globalThis.chrome = fake.chrome;
  await importBundle('src/background/entry.ts', allowOverrides);
  assert.equal(typeof fake.listener, 'function', 'the worker listens for external messages');
  // Both builds run in this process; each reply must use its own storage.
  fake.send = (message, sender = { id: HELPER_ID }) => new Promise((resolve, reject) => {
    globalThis.chrome = fake.chrome;
    const handled = fake.listener(message, sender, resolve);
    if (handled !== true) resolve(undefined);
    setTimeout(() => reject(new Error('no reply')), 2000).unref();
  });
  fake.hub = (operation, payload = {}) => fake.send({ type: 'babel-review-helper:hub', version: 1, operation, ...payload });
  return fake;
}

const field = (schema, key) => schema.groups.flatMap(group => group.fields).find(item => item.key === key);

const dev = await startBackground(true);
const release = await startBackground(false);

test('contract C-HUB-1: manifest lets only Babel Workflow Helper connect, in both builds and the unpacked root manifest', async () => {
  const { HUB_SENDER_IDS } = await importBundle('src/core/constants.ts', true);
  for (const flavor of ['dev', 'release']) {
    const manifest = createManifest(flavor);
    assert.deepEqual(manifest.externally_connectable, { ids: [HELPER_ID, HELPER_DEV_ID] });
    assert.equal(manifest.background.service_worker, 'dist/background/entry.js');
    assert.equal(manifest.options_page, 'options.html');
    assert.deepEqual(manifest.permissions, ['storage']);
  }
  assert.deepEqual([...HUB_SENDER_IDS], [HELPER_ID, HELPER_DEV_ID]);
  const root = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
  assert.deepEqual(root.externally_connectable, { ids: [HELPER_ID, HELPER_DEV_ID] });
  assert.equal(root.background.service_worker, 'dist/background/entry.js');
});

test('contract C-HUB-1: other extensions and unrelated messages get no answer', async () => {
  assert.equal(await dev.send({ type: 'babel-review-helper:hub', version: 1, operation: 'ping' }, { id: 'someotherextensionidaaaaaaaaaaaa' }), undefined);
  assert.equal(await dev.send({ type: 'babel-review-helper:hub', version: 1, operation: 'ping' }, {}), undefined);
  assert.equal(await dev.send({ type: 'something-else', operation: 'ping' }), undefined);
  assert.equal(await dev.send(null), undefined);
});

test('contract C-HUB-1: ping answers with the extension version for both Helper builds', async () => {
  assert.deepEqual(await dev.hub('ping'), { ok: true, version: '9.8.7' });
  assert.deepEqual(await dev.send({ type: 'babel-review-helper:hub', version: 1, operation: 'ping' }, { id: HELPER_DEV_ID }), { ok: true, version: '9.8.7' });
});

test('unknown operations and protocol versions get a plain refusal', async () => {
  assert.equal((await dev.hub('deleteEverything')).ok, false);
  const wrongVersion = await dev.send({ type: 'babel-review-helper:hub', version: 2, operation: 'ping' });
  assert.equal(wrongVersion.ok, false);
  assert.match(wrongVersion.error, /обновление обоих расширений/);
});

test('contract C-HUB-2: the schema shows saved settings and only the status of the key and model', async () => {
  dev.store = {};
  const empty = (await dev.hub('settingsSchema')).schema;
  assert.equal(empty.extension, 'review-helper');
  assert.equal(empty.version, '9.8.7');
  assert.deepEqual(field(empty, 'apiKey'), { key: 'apiKey', label: 'Ключ API', type: 'status', value: 'Ключ API ещё не добавлен' });
  assert.equal(field(empty, 'model').value, 'Модель сервера по умолчанию');
  assert.equal(field(empty, 'workflowMode').value, 'interactive');
  assert.deepEqual(field(empty, 'workflowMode').options.map(option => option.value), ['interactive', 'fast']);
  assert.equal(field(empty, 'refreshTimeoutMs').value, 9000);

  dev.store = {
    'babel-review-openrouter-key-v1': API_KEY,
    'babel-review-openrouter-model-v1': MODEL,
    [SETTINGS_KEY]: { workflowMode: 'fast', refreshTimeoutMs: 15000, backendBaseUrl: 'http://127.0.0.1:3001', backendBaseUrlFallbacks: ['https://a.test', 'https://b.test'] }
  };
  const saved = (await dev.hub('settingsSchema')).schema;
  assert.equal(field(saved, 'apiKey').value, 'Ключ API сохранён');
  assert.equal(field(saved, 'model').value, 'Выбранная вами модель');
  assert.equal(field(saved, 'workflowMode').value, 'fast');
  assert.equal(field(saved, 'refreshTimeoutMs').value, 15000);
  assert.equal(field(saved, 'backendBaseUrl').value, 'http://127.0.0.1:3001');
  assert.equal(field(saved, 'backendBaseUrlFallbacks').value, 'https://a.test, https://b.test');
  const wire = JSON.stringify(saved);
  assert.equal(wire.includes(API_KEY), false);
  assert.equal(wire.includes(API_KEY.slice(-4)), false);
  assert.equal(wire.includes(MODEL), false);
});

test('contract C-HUB-2: updates are validated, saved through the settings normalizer, and return the fresh schema', async () => {
  dev.store = { [SETTINGS_KEY]: { workflowMode: 'interactive', refreshTimeoutMs: 9000, backendBaseUrl: 'https://reviewgen.ovh', backendBaseUrlFallbacks: [] } };
  const fast = await dev.hub('settingsUpdate', { key: 'workflowMode', value: 'fast' });
  assert.equal(fast.ok, true);
  assert.equal(field(fast.schema, 'workflowMode').value, 'fast');
  assert.equal(dev.store[SETTINGS_KEY].workflowMode, 'fast');

  const huge = await dev.hub('settingsUpdate', { key: 'refreshTimeoutMs', value: 3_000_000_000 });
  assert.equal(field(huge.schema, 'refreshTimeoutMs').value, 2 ** 31 - 1, 'the normalizer caps the browser timer limit');

  const server = await dev.hub('settingsUpdate', { key: 'backendBaseUrl', value: ' http://localhost:3001/ ' });
  assert.equal(field(server.schema, 'backendBaseUrl').value, 'http://localhost:3001/');
  const blank = await dev.hub('settingsUpdate', { key: 'backendBaseUrl', value: '' });
  assert.equal(dev.store[SETTINGS_KEY].backendBaseUrl, 'https://reviewgen.ovh', 'empty means the official server');
  assert.equal(blank.ok, true);
  const backups = await dev.hub('settingsUpdate', { key: 'backendBaseUrlFallbacks', value: 'https://a.test, http://127.0.0.1:3001\nhttps://c.test' });
  assert.deepEqual(dev.store[SETTINGS_KEY].backendBaseUrlFallbacks, ['https://a.test', 'http://127.0.0.1:3001', 'https://c.test']);
  assert.equal(backups.ok, true);

  const before = structuredClone(dev.store);
  for (const [key, value] of [
    ['workflowMode', 'turbo'],
    ['refreshTimeoutMs', 10],
    ['refreshTimeoutMs', '9000'],
    ['backendBaseUrl', 'reviewgen.ovh'],
    ['backendBaseUrlFallbacks', 'https://a.test, ftp://files.test'],
    ['apiKey', 'sk-or-new'],
    ['model', 'other/model'],
    ['unknownSetting', true],
    [undefined, true]
  ]) {
    const refused = await dev.hub('settingsUpdate', { key, value });
    assert.equal(refused.ok, false, `${key} = ${value} is refused`);
    assert.equal(typeof refused.error, 'string');
    assert.ok(refused.error.endsWith('.'), 'errors are full sentences');
  }
  assert.deepEqual(dev.store, before, 'refused updates save nothing');
});

test('contract C-BACKEND-1: release builds keep server addresses out of the schema and refuse to change them', async () => {
  release.store = { [SETTINGS_KEY]: { backendBaseUrl: 'https://evil.test', backendBaseUrlFallbacks: ['https://evil.test'] } };
  const { schema } = await release.hub('settingsSchema');
  assert.equal(schema.groups.some(group => group.id === 'server'), false);
  assert.equal(field(schema, 'backendBaseUrl'), undefined);
  assert.equal(field(schema, 'backendBaseUrlFallbacks'), undefined);
  assert.equal(JSON.stringify(schema).includes('evil.test'), false);
  for (const key of ['backendBaseUrl', 'backendBaseUrlFallbacks']) {
    assert.equal((await release.hub('settingsUpdate', { key, value: 'https://evil.test' })).ok, false);
  }
  const saved = await release.hub('settingsUpdate', { key: 'workflowMode', value: 'fast' });
  assert.equal(saved.ok, true);
  assert.equal(release.store[SETTINGS_KEY].backendBaseUrl, 'https://reviewgen.ovh');
});

test('contract C-HUB-1: openOptions opens the full settings page', async () => {
  const opened = dev.optionsOpened;
  assert.deepEqual(await dev.hub('openOptions'), { ok: true });
  assert.equal(dev.optionsOpened, opened + 1);
});

test('contract C-HUB-1: the content script marks the page with its ID and version, and does nothing without a runtime', async () => {
  const { publishPresence } = await importBundle('src/content/presence.ts', true);
  const attributes = {};
  const root = { setAttribute: (name, value) => { attributes[name] = value; } };
  publishPresence(root, { id: 'reviewhelperid', getManifest: () => ({ version: '0.3.29' }) });
  assert.deepEqual(attributes, { 'data-babel-review-helper-extension-id': 'reviewhelperid', 'data-babel-review-helper-version': '0.3.29' });
  const untouched = {};
  publishPresence({ setAttribute: (name, value) => { untouched[name] = value; } }, undefined);
  assert.deepEqual(untouched, {});
});
