import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundled = (await build({
  entryPoints: ['src/content/lab-key.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
  define: {
    __DEFAULT_BACKEND_BASE_URL__: '"https://review.example.test"',
    __DEFAULT_BACKEND_BASE_URL_FALLBACKS__: '[]',
    __ALLOW_BACKEND_OVERRIDES__: 'true',
    __ENABLE_SUBMIT_ANALYTICS__: 'false'
  }
})).outputFiles[0].text;
const PROTOCOL = 'babel-review-lab-key-v1';

/** Loads the Lab content script on `origin` with `backendBaseUrl` saved, replays once, and returns the reply plus fetched URLs. */
async function replayOn(t, origin, backendBaseUrl) {
  const keys = ['window', 'location', 'document', 'MutationObserver', 'chrome', 'fetch'];
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => { for (const [key, d] of previous) { if (d) Object.defineProperty(globalThis, key, d); else Reflect.deleteProperty(globalThis, key); } });
  const win = new EventTarget();
  const fetched = [];
  const { promise: replied, resolve } = Promise.withResolvers();
  win.postMessage = (data, target) => {
    assert.equal(target, origin);
    queueMicrotask(() => {
      const event = new MessageEvent('message', { data, origin });
      Object.defineProperty(event, 'source', { value: win });
      win.dispatchEvent(event);
    });
  };
  win.addEventListener('message', event => { if (event.data?.direction === 'response') resolve(event.data.payload); });
  const values = {
    window: win,
    location: { origin, pathname: '/templates-lab' },
    document: { querySelector: () => null },
    MutationObserver: class { observe() {} disconnect() {} },
    chrome: { storage: { local: { get: async () => ({ 'babel.review.settings.v1': { backendBaseUrl }, 'babel-review-openrouter-key-v1': 'sk-or-unit-test' }) } } },
    fetch: async (url, init) => { fetched.push({ url: String(url), headers: JSON.stringify(init?.headers ?? {}) }); return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }); }
  };
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  await import(`data:text/javascript;base64,${Buffer.from(bundled + `\n//${Math.random()}`).toString('base64')}`);
  win.postMessage({ source: PROTOCOL, direction: 'request', requestId: 'r1', operation: 'replay', body: {} }, origin);
  return { reply: await replied, fetched };
}

test('a localhost page on another port gets no key-bearing request', async t => {
  const { reply, fetched } = await replayOn(t, 'http://localhost:5173', 'http://localhost:3001');
  assert.equal(reply.ok, false);
  assert.match(reply.error, /not the configured review backend/);
  assert.deepEqual(fetched, []);
});

test('the configured local Lab origin still replays with the key', async t => {
  const { reply, fetched } = await replayOn(t, 'http://localhost:3001', 'http://localhost:3001');
  assert.equal(reply.ok, true, reply.error);
  assert.equal(fetched.length, 1);
  assert.match(fetched[0].url, /^http:\/\/localhost:3001\/api\/templates-lab\/replay/);
});
