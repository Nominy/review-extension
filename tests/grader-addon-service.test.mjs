import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundled = await build({
  entryPoints: ['src/services/grader-addon-service.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
  define: {
    __DEFAULT_BACKEND_BASE_URL__: '"http://127.0.0.1:3001"',
    __DEFAULT_BACKEND_BASE_URL_FALLBACKS__: '[]',
    __ALLOW_BACKEND_OVERRIDES__: 'true',
    __ENABLE_SUBMIT_ANALYTICS__: 'false'
  }
});
const { registerGraderAddon } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const PROTOCOL = 'babel-review-grader-v1';
const TIME_SCALE = 100;

/** Same-origin page window whose timers run TIME_SCALE times faster, with a Grader addon that answers only grade-driven prepares. */
function setup(t, onAddonRequest) {
  const previous = new Map(['window', 'chrome', 'fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const win = new EventTarget();
  win.location = { origin: 'https://dashboard.babel.audio', href: 'https://dashboard.babel.audio/review' };
  win.setTimeout = (handler, ms) => setTimeout(handler, ms / TIME_SCALE);
  win.clearTimeout = clearTimeout;
  win.postMessage = (data, origin) => {
    assert.equal(origin, win.location.origin);
    queueMicrotask(() => {
      const event = new MessageEvent('message', { data, origin });
      Object.defineProperty(event, 'source', { value: win });
      win.dispatchEvent(event);
    });
  };
  win.addEventListener('message', event => {
    if (event.data?.direction === 'addon-request') onAddonRequest(event.data, win);
  });
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: win },
    chrome: { configurable: true, value: { storage: { local: { get: async () => ({ 'babel-review-openrouter-key-v1': 'sk-or-unit-test' }) } } } },
    // The grading backend never answers; only the Helper's own abort ends the request.
    fetch: { configurable: true, value: (url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('Grading request timed out.')));
    }) }
  });
  t.after(() => {
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
  });
  return { win, helper: registerGraderAddon(async () => { throw new Error('not used'); }) };
}

test('contract C-GRADE-3: a slow grade reports the Helper request timeout instead of a missing Grader', async t => {
  const { helper } = setup(t, (message, win) => {
    if (message.operation !== 'prepare') return;
    const gradeRequestId = `grade-${message.requestId}`;
    // The Grader relays prepare as a grade request and returns the Helper's answer.
    win.addEventListener('message', event => {
      if (event.data?.direction !== 'response' || event.data.requestId !== gradeRequestId) return;
      win.postMessage({ source: PROTOCOL, direction: 'addon-response', requestId: message.requestId, payload: event.data.payload }, win.location.origin);
    });
    win.postMessage({ source: PROTOCOL, direction: 'request', requestId: gradeRequestId, operation: 'grade', input: message.input }, win.location.origin);
  });
  await assert.rejects(helper.prepare('run-1', {}), /Grading request timed out/);
});

test('contract C-GRADE-3: a Grader that never answers prepare is told to cancel that run', async t => {
  const cancelled = [];
  const { helper } = setup(t, (message, win) => {
    if (message.operation !== 'cancel') return;
    cancelled.push(message.runId);
    win.postMessage({ source: PROTOCOL, direction: 'addon-response', requestId: message.requestId, payload: { ok: true } }, win.location.origin);
  });
  await assert.rejects(helper.prepare('run-1', {}), /didn't respond/);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(cancelled, ['run-1']);
});

test('contract C-GRADE-1: a burst of page grade requests reaches the backend once', async t => {
  const { win } = setup(t, () => undefined);
  let backendCalls = 0;
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: () => { backendCalls++; return new Promise(() => undefined); } });
  const replies = [];
  win.addEventListener('message', event => { if (event.data?.direction === 'response') replies.push(event.data.payload); });
  for (let index = 0; index < 5; index++) {
    win.postMessage({ source: PROTOCOL, direction: 'request', requestId: `burst-${index}`, operation: 'grade', input: {} }, win.location.origin);
  }
  win.postMessage({ source: PROTOCOL, direction: 'request', requestId: 'bad-shape', operation: 'grade', input: 'x' }, win.location.origin);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(backendCalls, 1);
  assert.equal(replies.filter(reply => /already running/.test(reply.error)).length, 5);
});

test('contract C-GRADE-1: a grade input that is not a JSON object is refused without reaching the backend', async t => {
  const { win } = setup(t, () => undefined);
  let backendCalls = 0;
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: () => { backendCalls++; return new Promise(() => undefined); } });
  const replies = new Map();
  win.addEventListener('message', event => { if (event.data?.direction === 'response') replies.set(event.data.requestId, event.data.payload); });
  const circular = {};
  circular.self = circular;
  for (const [requestId, input] of [['text', 'x'], ['list', [1]], ['empty', null], ['circular', circular]]) {
    win.postMessage({ source: PROTOCOL, direction: 'request', requestId, operation: 'grade', input }, win.location.origin);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(backendCalls, 0);
  assert.deepEqual([...replies.values()].map(reply => reply.ok), [false, false, false, false]);
  assert.match(replies.get('text').error, /must be an object/);
  assert.match(replies.get('circular').error, /must be JSON/);
});
