import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const rootDir = fileURLToPath(new URL('../', import.meta.url));

const CURRENT_L2_ID = '22222222-2222-4222-8222-222222222222';
const STALE_ID = '33333333-3333-4333-8333-333333333333';

function action(actionId) {
  return {
    actionId,
    actionLevel: 2,
    actionDecision: 'current-decision',
    annotations: [
      {
        id: `annotation-${actionId}`,
        reviewActionId: actionId,
        type: 'rating',
        content: 'Looks right.',
        processedRecordingId: 'recording-1',
        category: 'Word Accuracy'
      }
    ],
    recordings: [
      {
        id: 'recording-1',
        transcriptionChunkId: 'chunk-1',
        audioUrl: '',
        referenceText: '',
        hypothesisText: ''
      }
    ],
    capturedAt: '2026-07-08T00:00:02.000Z',
    extractedReviewActionId: actionId,
    extractedFrom: 'test'
  };
}

function responseFromText(bodyText) {
  return {
    ok: true,
    status: 200,
    async text() {
      return bodyText;
    },
    clone() {
      return responseFromText(bodyText);
    }
  };
}

function makeDocument({ scriptTexts = [], visibleText = '', nativeAnnotations, nativeSlateChildren, ratingAnchors } = {}) {
  const scripts = scriptTexts.map((text) => ({
    text,
    textContent: text,
    innerText: text,
    innerHTML: text
  }));
  const body = {
    textContent: visibleText,
    innerText: visibleText,
    innerHTML: visibleText
  };
  const documentElement = {
    textContent: visibleText,
    innerText: visibleText,
    innerHTML: visibleText
  };
  const root = { stateNode: {} };
  root.stateNode.current = root;
  const workbench = { return: root, memoizedProps: { reviewActionId: CURRENT_L2_ID, transcriptionChunkProcessedRecordings: [] } };
  const panel = { return: workbench, memoizedProps: { annotations: nativeAnnotations, saveState: { dirty: true }, renderTranscript() {}, onSave() {} } };
  const transcript = {
    return: panel,
    memoizedProps: {
      turns: nativeAnnotations,
      editingId: nativeSlateChildren ? nativeAnnotations[0].id : null,
      handlers: { onActivate() {}, onDeactivate() {}, onSelect() {}, onChangeText() {} }
    }
  };
  root.child = workbench; workbench.child = panel; panel.child = transcript;
  if (nativeSlateChildren) {
    const turn = { return: transcript, memoizedProps: { turn: nativeAnnotations[0] } };
    turn.child = { return: turn, memoizedProps: { editor: { children: [{ children: nativeSlateChildren }], apply() {}, insertData() {} } } };
    transcript.child = turn;
  }
  const seed = { '__reactFiber$test': { return: transcript } };

  return {
    currentScript: { dataset: {} },
    scripts,
    body,
    documentElement,
    querySelectorAll(selector) {
      if (ratingAnchors && selector === '[role="radio"][value="1"]') return ratingAnchors;
      if (nativeAnnotations && (String(selector).includes('main') || selector === '*')) return [seed];
      return String(selector).includes('script') ? scripts : [];
    },
    getElementsByTagName(tagName) {
      return String(tagName).toLowerCase() === 'script' ? scripts : [];
    }
  };
}

async function loadPageBridgeHarness({ resourceUrls = [], scriptTexts = [], visibleText = '', fetchResponse, fetchImpl, nativeAnnotations, nativeSlateChildren, ratingAnchors } = {}) {
  const result = await build({
    entryPoints: [path.join(rootDir, 'src/content/page-bridge.ts')],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'PageBridgeBundle',
    write: false
  });

  const messages = [];
  const listeners = new Map();
  const fetchCalls = [];
  const performance = {
    getEntriesByType(type) {
      assert.equal(type, 'resource');
      return resourceUrls.map((name) => ({ name }));
    }
  };
  const document = makeDocument({ scriptTexts, visibleText, nativeAnnotations, nativeSlateChildren, ratingAnchors });
  class FakeXMLHttpRequest {
    responseType = '';
    responseText = '';
    status = 200;
    listeners = [];
    open() {}
    send() {
      for (const [type, listener] of this.listeners) {
        if (type === 'loadend') listener();
      }
    }
    addEventListener(type, listener) { this.listeners.push([type, listener]); }
  }
  const window = {
    __babelReviewPageBridgeInstalled: false,
    location: { href: 'https://dashboard.babel.audio/review' },
    postMessage(message) {
      messages.push(message);
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    fetch: fetchImpl || (async (url, init) => {
      const urlText = String(url);
      fetchCalls.push({ url: urlText, init });
      if (fetchResponse && !urlText.includes('transcriptions.getReviewActionDataById')) {
        return responseFromText(fetchResponse);
      }
      assert.equal(
        urlText.includes('transcriptions.getReviewActionsForChunk'),
        false,
        'current review discovery must not depend on getReviewActionsForChunk when the page payload exposes the ID'
      );
      if (urlText.includes('transcriptions.getReviewActionDataById')) {
        const requestBody = JSON.parse(init.body);
        const reviewActionId = requestBody['0'].json.reviewActionId;
        return responseFromText(JSON.stringify([{ result: { data: { json: action(reviewActionId) } } }]));
      }
      throw new Error(`unexpected fetch: ${urlText}`);
    })
  };
  window.window = window;

  const context = vm.createContext({
    console,
    window,
    document,
    XMLHttpRequest: FakeXMLHttpRequest,
    URL,
    URLSearchParams,
    Request,
    Response,
    FormData,
    Blob,
    ArrayBuffer,
    Date,
    setTimeout,
    clearTimeout,
    AbortController,
    performance,
    ...(ratingAnchors ? { requestAnimationFrame: callback => setImmediate(callback) } : {})
  });

  const bundleText = result.outputFiles[0].text;
  const inject = () => vm.runInContext(bundleText, context, { filename: 'page-bridge-current-review-id-test-bundle.js' });
  inject();
  return { messages, listeners, fetchCalls, window, XMLHttpRequest: FakeXMLHttpRequest, inject };
}

async function flushBridgeMessage(messages, type) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (messages.some((message) => message.type === type)) {
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`timed out waiting for ${type}`);
}

function sendFetchCurrentReviewActionCommand(listeners, window) {
  const messageHandler = listeners.get('message');
  assert.equal(typeof messageHandler, 'function', 'page bridge should install the command listener');
  messageHandler({
    source: window,
    data: {
      source: 'babel-review-overlay',
      type: 'fetch-current-review-action-data'
    }
  });
}

async function assertCurrentReviewActionFetchedFromPage(harness) {
  sendFetchCurrentReviewActionCommand(harness.listeners, harness.window);
  await flushBridgeMessage(harness.messages, 'review-action-captured');

  const dataCalls = harness.fetchCalls.filter((call) => call.url.includes('transcriptions.getReviewActionDataById'));
  assert.equal(dataCalls.length, 1, 'bridge should auto-fetch the current review action data exactly once');
  assert.equal(dataCalls[0].url, '/api/trpc/transcriptions.getReviewActionDataById?batch=1');
  assert.equal(dataCalls[0].init.method, 'POST');
  assert.equal(dataCalls[0].init.credentials, 'include');
  assert.equal(dataCalls[0].init.headers['Content-Type'], 'application/json');
  const dataInput = JSON.parse(dataCalls[0].init.body);
  assert.equal(dataInput['0'].json.reviewActionId, CURRENT_L2_ID);

  const event = harness.messages.find((message) => message.type === 'review-action-captured');
  assert.equal(event.source, 'babel-review-helper');
  assert.equal(event.payload.endpoint, 'getReviewActionDataById');
  assert.equal(event.payload.ok, true);
  assert.equal(event.payload.autoFetch, true);
  assert.equal(event.payload.manualTrigger, true);
  assert.equal(event.payload.triggeredByEndpoint, 'page-context');
  assert.equal(event.payload.triggeredByUrl, 'https://dashboard.babel.audio/review');
  assert.equal(event.payload.extractedReviewActionId, CURRENT_L2_ID);
  assert.equal(JSON.parse(event.payload.requestBody)['0'].json.reviewActionId, CURRENT_L2_ID);
  assert.equal(JSON.parse(event.payload.responseBody)[0].result.data.json.actionId, CURRENT_L2_ID);
}

test('page bridge fetches current review action discovered from a Next React payload when no performance action entry exists', async () => {
  const nextPayload = `self.__next_f.push([1,"$L16","\\\"reviewActionId\\\":\\\"${CURRENT_L2_ID}\\\",\\\"status\\\":\\\"current\\\""]);`;
  const harness = await loadPageBridgeHarness({
    resourceUrls: [
      '/api/trpc/transcriptions.getReviewActionDataById?batch=1',
      `/api/trpc/someOtherProcedure?input=${encodeURIComponent(JSON.stringify({ reviewActionId: STALE_ID }))}`
    ],
    scriptTexts: [nextPayload]
  });

  await assertCurrentReviewActionFetchedFromPage(harness);
});

test('page bridge fetches current review action discovered from visible support ID text when no performance action entry exists', async () => {
  const harness = await loadPageBridgeHarness({
    resourceUrls: ['/api/trpc/someOtherProcedure?batch=1'],
    visibleText: `Support\nID: ${CURRENT_L2_ID}\nUse this ID when contacting Babel support.`
  });

  await assertCurrentReviewActionFetchedFromPage(harness);
});

for (const transport of ['fetch', 'xhr']) {
  test(`${transport} capture uses claim responses only and preserves request precedence elsewhere`, async () => {
    const cases = [
      {
        endpoint: 'claimNextReviewActionFromReviewQueue',
        response: `{"json":{}}{"json":{"actionId":"${CURRENT_L2_ID}"}}`,
        expectedId: CURRENT_L2_ID,
        expectedSource: 'response'
      },
      {
        endpoint: 'claimNextReviewActionFromReviewQueue',
        response: '{}',
        expectedId: '',
        expectedSource: ''
      },
      {
        endpoint: 'submitTranscriptReviewAction',
        response: JSON.stringify({ actionId: CURRENT_L2_ID }),
        expectedId: STALE_ID,
        expectedSource: 'request'
      },
      {
        endpoint: 'submitTranscriptReviewAction',
        request: 'invalid',
        response: JSON.stringify([{ actionId: CURRENT_L2_ID }]),
        expectedId: CURRENT_L2_ID,
        expectedSource: 'response'
      }
    ];

    for (const scenario of cases) {
      const harness = await loadPageBridgeHarness({ fetchResponse: scenario.response });
      const url = `/api/trpc/transcriptions.${scenario.endpoint}?batch=1`;
      const body = scenario.request ?? JSON.stringify({ 0: { json: { reviewActionId: STALE_ID } } });
      if (transport === 'fetch') {
        await harness.window.fetch(url, { method: 'POST', body });
      } else {
        const xhr = new harness.XMLHttpRequest();
        xhr.open('POST', url);
        xhr.responseText = scenario.response;
        xhr.send(body);
      }

      const capture = harness.messages.find(
        (message) => message.type === 'review-action-captured' && message.payload.transport === transport
      );
      assert.ok(capture, `${scenario.endpoint} should emit a ${transport} capture`);
      assert.equal(capture.payload.extractedReviewActionId, scenario.expectedId);
      assert.equal(capture.payload.extractedFrom, scenario.expectedSource);
    }
  });
}

test('re-injecting the page bridge leaves the installed fetch and XHR capture untouched', async () => {
  const harness = await loadPageBridgeHarness({ fetchResponse: '{}' });
  const installedFetch = harness.window.fetch;
  const installedOpen = harness.XMLHttpRequest.prototype.open;
  const installedSend = harness.XMLHttpRequest.prototype.send;
  harness.inject();
  assert.equal(harness.window.fetch, installedFetch);
  assert.equal(harness.XMLHttpRequest.prototype.open, installedOpen);
  assert.equal(harness.XMLHttpRequest.prototype.send, installedSend);

  const url = '/api/trpc/transcriptions.submitTranscriptReviewAction?batch=1';
  const body = JSON.stringify({ 0: { json: { reviewActionId: STALE_ID } } });
  await harness.window.fetch(url, { method: 'POST', body });
  const xhr = new harness.XMLHttpRequest();
  xhr.open('POST', url);
  xhr.responseText = '{}';
  xhr.send(body);

  for (const transport of ['fetch', 'xhr']) {
    const captures = harness.messages.filter(
      (message) => message.type === 'review-action-captured' && message.payload.transport === transport
    );
    assert.equal(captures.length, 1, `${transport} request should be captured exactly once`);
  }
});

test('contract C-CAPTURE-1: current native workbench annotations overlay capture without changing the caller network response', async () => {
  const nativeAnnotations = [{ id: 'live-turn', content: 'Unsaved Slate text', processedRecordingId: 'track', startTimeInSeconds: 1, endTimeInSeconds: 2 }];
  const harness = await loadPageBridgeHarness({ nativeAnnotations, visibleText: `ID: ${STALE_ID}` });
  await assertCurrentReviewActionFetchedFromPage(harness);
  const entry = harness.messages.find(message => message.type === 'review-action-captured').payload;
  assert.equal(entry.liveTranscript.reviewActionId, CURRENT_L2_ID);
  assert.equal(entry.liveTranscript.annotations[0].content, 'Unsaved Slate text');
  assert.equal(JSON.parse(entry.responseBody)[0].result.data.json.annotations[0].content, 'Looks right.');
});

test('contract C-CAPTURE-1: native overlay is never attached to an unrelated task response', async () => {
  const harness = await loadPageBridgeHarness({ nativeAnnotations: [{ id: 'live-turn', content: 'Unsaved Slate text' }] });
  const response = await harness.window.fetch('/api/trpc/transcriptions.getReviewActionDataById?batch=1', {
    method: 'POST', body: JSON.stringify({ 0: { json: { reviewActionId: STALE_ID } } })
  });
  assert.equal(JSON.parse(await response.text())[0].result.data.json.actionId, STALE_ID);
  await flushBridgeMessage(harness.messages, 'review-action-captured');
  const entry = harness.messages.find(message => message.type === 'review-action-captured').payload;
  assert.equal(entry.liveTranscript, undefined);
});

for (const [name, nativeSlateChildren, expected] of [
  ['raw text and tag', [{ text: 'New ' }, { type: 'tag', raw: '[смех]', children: [{ text: '' }] }, { text: ' text.' }], 'New [смех] text.'],
  ['empty live text', [{ text: '' }], ''],
  ['unchanged text', [{ text: 'Committed native text' }], 'Committed native text']
]) {
  test(`contract C-CAPTURE-1: current capture includes pending native Slate ${name} before debounce without mutating committed annotations`, async () => {
    const nativeAnnotations = [{ id: 'live-turn', content: 'Committed native text', processedRecordingId: 'track', startTimeInSeconds: 1, endTimeInSeconds: 2, metadata: { assertion: true } }];
    const harness = await loadPageBridgeHarness({ nativeAnnotations, nativeSlateChildren });
    await assertCurrentReviewActionFetchedFromPage(harness);
    const entry = harness.messages.find(message => message.type === 'review-action-captured').payload;
    assert.equal(entry.liveTranscript.annotations[0].content, expected);
    assert.equal(entry.liveTranscript.annotations[0].metadata.assertion, true);
    assert.equal(nativeAnnotations[0].content, 'Committed native text');
    assert.equal(JSON.parse(entry.responseBody)[0].result.data.json.annotations[0].content, 'Looks right.');
  });
}

test('a capture waiting for audio links is never overtaken by a newer task capture', async () => {
  const audioLookup = Promise.withResolvers();
  const withAudio = (actionId) => ({
    ...action(actionId),
    transcriptionChunkProcessedRecordings: [{ id: 'r', processedRecordingId: 'track', chunkedProcessedRecordingId: 'chunk' }],
    processedRecordingUriMap: { chunk: 's3://recordings/audio.wav' }
  });
  const harness = await loadPageBridgeHarness({
    fetchImpl: async (url, init) => {
      if (String(url).includes('application.getAudioPresignedUrls')) {
        await audioLookup.promise;
        return { ok: false, status: 500 };
      }
      const reviewActionId = JSON.parse(init.body)['0'].json.reviewActionId;
      const json = reviewActionId === STALE_ID ? withAudio(reviewActionId) : action(reviewActionId);
      return responseFromText(JSON.stringify([{ result: { data: { json } } }]));
    }
  });
  const url = '/api/trpc/transcriptions.getReviewActionDataById?batch=1';
  for (const reviewActionId of [STALE_ID, CURRENT_L2_ID]) {
    await harness.window.fetch(url, { method: 'POST', body: JSON.stringify({ 0: { json: { reviewActionId } } }) });
  }
  audioLookup.resolve();
  for (let attempt = 0; attempt < 10; attempt += 1) await new Promise(resolve => setImmediate(resolve));
  const captured = harness.messages.filter(message => message.type === 'review-action-captured');
  assert.deepEqual(captured.map(message => message.payload.extractedReviewActionId), [STALE_ID, CURRENT_L2_ID]);
});

test('a failed claim auto-fetch is retried when the same review is claimed again', async () => {
  let dataFetches = 0;
  const harness = await loadPageBridgeHarness({
    fetchImpl: async (url, init) => {
      if (String(url).includes('claimNextReviewActionFromReviewQueue')) return responseFromText(`{"json":{"actionId":"${CURRENT_L2_ID}"}}`);
      dataFetches += 1;
      if (dataFetches === 1) throw new Error('offline');
      return responseFromText(JSON.stringify([{ result: { data: { json: action(JSON.parse(init.body)['0'].json.reviewActionId) } } }]));
    }
  });
  const claim = () => harness.window.fetch('/api/trpc/transcriptions.claimNextReviewActionFromReviewQueue?batch=1', { method: 'POST', body: '{}' });
  await claim();
  for (let attempt = 0; attempt < 10; attempt += 1) await new Promise(resolve => setImmediate(resolve));
  await claim();
  for (let attempt = 0; attempt < 10; attempt += 1) await new Promise(resolve => setImmediate(resolve));
  assert.equal(dataFetches, 2);
  const autoFetched = harness.messages.filter(message => message.payload.autoFetch && message.payload.ok);
  assert.equal(autoFetched.length, 1);
});

test('reviewer ratings are prefilled once the bridge is installed, without a command sent before it loaded', async () => {
  const dispatched = [];
  const hostRoot = { tag: 3, stateNode: {} };
  hostRoot.stateNode.current = hostRoot;
  const reviewer = { return: hostRoot, memoizedProps: { reviewActionLevel: 2 } };
  const ratings = { otherFeedback: '', accuracy: { rating: null, comment: '' }, style: { rating: 2, comment: '' } };
  const owner = {
    return: reviewer,
    memoizedProps: { reviewActionId: CURRENT_L2_ID, initialFeedback: null, readOnly: false, isOpen: true, isLoading: false },
    memoizedState: { memoizedState: ratings, queue: { lastRenderedReducer() {}, dispatch: update => dispatched.push(update(ratings)) } }
  };
  const anchor = { '__reactFiber$test': { return: owner } };
  await loadPageBridgeHarness({ ratingAnchors: [anchor] });
  for (let attempt = 0; attempt < 10; attempt += 1) await new Promise(resolve => setImmediate(resolve));
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].accuracy.rating, 1);
  assert.equal(dispatched[0].style.rating, 2);
});
