import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundled = (await build({
  entryPoints: ['src/content/lab-key.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
  define: {
    __DEFAULT_BACKEND_BASE_URL__: '"https://reviewgen.ovh"',
    __DEFAULT_BACKEND_BASE_URL_FALLBACKS__: '[]',
    __ALLOW_BACKEND_OVERRIDES__: 'true',
    __ENABLE_SUBMIT_ANALYTICS__: 'false'
  }
})).outputFiles[0].text;
const PROTOCOL = 'babel-review-lab-key-v1';
const KEY = 'sk-or-unit-test';

/** Loads the Lab content script on `origin` with `backendBaseUrl` saved, replays once, and returns the reply plus the requests sent. */
async function replayOn(origin, backendBaseUrl) {
  const keys = ['window', 'location', 'document', 'MutationObserver', 'chrome', 'fetch'];
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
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
    chrome: { storage: { local: { get: async () => ({ 'babel.review.settings.v1': { backendBaseUrl }, 'babel-review-openrouter-key-v1': KEY }) } } },
    fetch: async (url, init) => { fetched.push({ url: String(url), headers: init?.headers ?? {} }); return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }); }
  };
  try {
    for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
    await import(`data:text/javascript;base64,${Buffer.from(bundled + `\n//${Math.random()}`).toString('base64')}`);
    win.postMessage({ source: PROTOCOL, direction: 'request', requestId: 'r1', operation: 'replay', body: {} }, origin);
    return { reply: await replied, fetched };
  } finally {
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
  }
}

test('contract C-LAB-1: Templates Lab on a local origin replays with the saved key whatever backend address is configured', async () => {
  // 7c80a43 pinned the key to the configured backend origin; that broke Lab use on localhost and was reverted in 266b674.
  for (const [origin, backendBaseUrl] of [['http://localhost:3001', 'https://reviewgen.ovh'], ['http://127.0.0.1:5173', 'http://localhost:3001']]) {
    const { reply, fetched } = await replayOn(origin, backendBaseUrl);
    assert.equal(reply.ok, true, reply.error);
    assert.equal(fetched.length, 1);
    assert.equal(fetched[0].url, `${origin}/api/templates-lab/replay`);
    assert.equal(fetched[0].headers['X-OpenRouter-Key'], KEY);
  }
});
