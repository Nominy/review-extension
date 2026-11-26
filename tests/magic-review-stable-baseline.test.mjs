import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const rootDir = fileURLToPath(new URL('../', import.meta.url));

const CURRENT_L2_ID = '22222222-2222-4222-8222-222222222222';
const SECOND_CURRENT_L2_ID = '55555555-5555-4555-8555-555555555555';
const STABLE_L1_ID = '11111111-1111-4111-8111-111111111111';
const UNREVIEWED_L0_ID = '00000000-0000-4000-8000-000000000000';
const STORED_STALE_ID = '33333333-3333-4333-8333-333333333333';

function action(actionId, actionLevel, transcriptionChunkId = 'chunk-1') {
  return {
    actionId,
    actionLevel,
    actionDecision: `decision-${actionLevel}`,
    annotations: [
      {
        id: `annotation-${actionId}`,
        reviewActionId: actionId,
        type: 'rating',
        content: `content-${actionLevel}`,
        processedRecordingId: 'recording-1',
        category: 'Word Accuracy'
      }
    ],
    recordings: [
      {
        id: 'recording-1',
        transcriptionChunkId,
        audioUrl: '',
        referenceText: '',
        hypothesisText: ''
      }
    ],
    capturedAt: `2026-07-08T00:00:0${actionLevel}.000Z`,
    extractedReviewActionId: actionId,
    extractedFrom: 'test'
  };
}

function captured(actionId, actionLevel, transcriptionChunkId = 'chunk-1') {
  return {
    endpoint: 'getReviewActionDataById',
    status: 200,
    ok: true,
    url: `/api/trpc/transcriptions.getReviewActionDataById?reviewActionId=${actionId}`,
    method: 'POST',
    responseBody: '{}',
    requestBody: '{}',
    capturedAt: `2026-07-08T00:00:0${actionLevel}.000Z`,
    extractedReviewActionId: actionId,
    normalized: action(actionId, actionLevel, transcriptionChunkId)
  };
}

function storedSession(actionId, actionLevel = 0) {
  const baseline = action(actionId, actionLevel);
  return {
    reviewActionId: actionId,
    original: baseline,
    current: baseline,
    originalCapturedAt: baseline.capturedAt,
    currentCapturedAt: baseline.capturedAt
  };
}

function baseSettings(workflowMode = 'fast') {
  return {
    backendBaseUrl: 'https://reviewgen.test',
    backendBaseUrlFallbacks: [],
    refreshTimeoutMs: 1000,
    workflowMode
  };
}

function mockPlugin() {
  const modules = new Map([
    [
      './runtime-config',
      `export const DEFAULT_SETTINGS = { backendBaseUrl: 'https://reviewgen.test', backendBaseUrlFallbacks: [], refreshTimeoutMs: 1000, workflowMode: 'fast' };
       export const RUNTIME_POLICY = { enableSubmitAnalytics: false };
       export function sanitizeSettings(settings = {}) { return { ...DEFAULT_SETTINGS, ...settings }; }`
    ],
    [
      './storage',
      `import { sanitizeSettings } from './runtime-config';
       export async function loadSettings() {
         return sanitizeSettings(globalThis.__kernelHarness.storedState?.settings || globalThis.__kernelHarness.settings || {});
       }
       export function onSettingsChanged(listener) {
         const harness = globalThis.__kernelHarness;
         (harness.settingsListeners ??= []).push(listener);
       }
       export async function clearLegacyReviewSnapshots() {
         const harness = globalThis.__kernelHarness;
         harness.storedState = { ...harness.storedState, sessions: {}, selectedSessionId: '' };
         harness.savedStates.push(harness.storedState);
       }`
    ],
    [
      './backend-client',
      `export async function generate(args) {
         globalThis.__kernelHarness.backendCalls.push({ type: 'generate', args });
         if (globalThis.__kernelHarness.onGenerate) await globalThis.__kernelHarness.onGenerate();
         return globalThis.__kernelHarness.generateResult || { llm: { feedback: [{ category: 'Word Accuracy', rating: 'good', comment: 'Looks right.' }] } };
       }
       export async function createReviewSession(args) {
         globalThis.__kernelHarness.backendCalls.push({ type: 'createReviewSession', args });
         return globalThis.__kernelHarness.sessionResult || { sessionId: 'session-1', reviewActionId: args.reviewActionId, cards: [], comments: { sessionComment: '', cardComments: {} } };
       }
       export async function submitTranscriptReviewActionAnalytics(args) { globalThis.__kernelHarness.backendCalls.push({ type: 'analytics', args }); }
       export async function decideReviewSessionSuggestion(args) { return globalThis.__kernelHarness.onDecide(args); }
       export async function finalizeReviewSession(args) {
         globalThis.__kernelHarness.backendCalls.push({ type: 'finalizeReviewSession', args });
         return globalThis.__kernelHarness.finalizeResult;
       }
       export async function generateReviewSessionSuggestions(args) { return globalThis.__kernelHarness.onSuggestions(args); }
       export async function searchReviewTemplates(args) { return globalThis.__kernelHarness.onSearchTemplates(args); }
       export async function clearReviewSessionCardTemplateMatch(args) { return globalThis.__kernelHarness.onTemplateClear(args); }
       export async function saveReviewSessionComments(args) { return globalThis.__kernelHarness.onSaveComments(args); }
       export async function updateReviewSessionCardTemplateMatch(args) { return globalThis.__kernelHarness.onTemplateMatch(args); }`
    ],
    [
      '../parsers/review-action-parser',
      `export function extractNormalizedFromEntry(entry) { return entry && entry.normalized ? entry.normalized : null; }`
    ],
    [
      '../services/page-bridge-service',
      `export function createPageBridgeService() {
         const harness = globalThis.__kernelHarness;
         const capturedHandlers = [];
         const diffHandlers = [];
         const bridge = {
           capturedHandlers,
           diffHandlers,
           emitCaptured(entry) { for (const handler of capturedHandlers) handler(entry); },
           emitDiff(payload) { for (const handler of diffHandlers) handler(payload); }
         };
         harness.bridge = bridge;
         return {
           inject() { harness.commands.push({ type: 'inject' }); },
           prefillReviewerRatings() { harness.prefillCalls += 1; },
           fetchCurrentReviewAction() {
             harness.commands.push({ type: 'fetchCurrentReviewAction' });
             if (harness.onFetchCurrentReviewAction) harness.onFetchCurrentReviewAction(bridge);
           },
           fetchReviewAction(reviewActionId) {
             harness.commands.push({ type: 'fetchReviewAction', reviewActionId });
             if (harness.onFetchReviewAction) harness.onFetchReviewAction(reviewActionId, bridge);
           },
           fetchTranscriptionDiff(reviewActionId) {
             const payload = { reviewActionId };
             harness.commands.push({ type: 'fetchTranscriptionDiff', payload });
             if (harness.onFetchTranscriptionDiff) harness.onFetchTranscriptionDiff(payload, bridge);
           },
           onReviewActionCaptured(handler) { capturedHandlers.push(handler); },
           onTranscriptionDiff(handler) { diffHandlers.push(handler); }
         };
       }`
    ],
    [
      '../services/review-form-service',
      `export function createReviewFormService() {
         const harness = globalThis.__kernelHarness;
         return {
           ensure(callback) { harness.magicReview = callback; },
           setState(state, label) { harness.formStates.push({ state, label }); },
           setGradingStatus() {},
           pushToast(message, isError) { harness.toasts.push({ message, isError }); },
           async applyFeedback(feedback) { harness.appliedFeedback.push(feedback); return { applied: feedback.length }; },
           collectInputBoxesSnapshot() { return []; }
         };
       }`
    ],
    [
      '../services/review-dialog-service',
      `export function createReviewDialogService() {
         const harness = globalThis.__kernelHarness;
         return {
           mount(callbacks) { harness.dialogCallbacks = callbacks; },
           openLoading(message) { harness.dialogOpen = true; harness.dialogEvents.push({ type: 'openLoading', message }); },
           renderSession(session, message) { harness.dialogEvents.push({ type: 'renderSession', session, message }); },
           setBusy(isBusy, message) { harness.dialogEvents.push({ type: 'setBusy', isBusy, message }); },
           setStatus(message, isError) { harness.dialogEvents.push({ type: 'setStatus', message, isError }); },
           close() { harness.dialogOpen = false; harness.dialogEvents.push({ type: 'close' }); },
           isOpen() { return Boolean(harness.dialogOpen); },
           clearTemplateSearchState(cardId) { harness.dialogEvents.push({ type: 'clearTemplateSearchState', cardId }); },
           setTemplateSearchState(cardId, state) { harness.dialogEvents.push({ type: 'setTemplateSearchState', cardId, state }); }
         };
       }`
    ]
  ]);

  return {
    name: 'magic-review-test-mocks',
    setup(buildContext) {
      buildContext.onResolve({ filter: /.*/ }, (args) => {
        if (modules.has(args.path)) {
          return { path: args.path, namespace: 'magic-review-mock' };
        }
        return null;
      });
      buildContext.onLoad({ filter: /.*/, namespace: 'magic-review-mock' }, (args) => ({
        contents: modules.get(args.path),
        loader: 'js'
      }));
    }
  };
}

async function loadKernelHarness({ href = `https://dashboard.babel.audio/review?reviewActionId=${CURRENT_L2_ID}`, storedState, grader, storeD1 = false, beforeStart } = {}) {
  const result = await build({
    entryPoints: [path.join(rootDir, 'src/core/kernel.ts')],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'KernelBundle',
    write: false,
    define: {__BABEL_STORE_D1__:JSON.stringify(storeD1)},
    plugins: [mockPlugin()]
  });

  const window = {
    location: { href },
    setTimeout,
    clearTimeout,
    addEventListener() {},
    console
  };
  const harness = {
    storedState,
    savedStates: [],
    commands: [],
    prefillCalls: 0,
    backendCalls: [],
    formStates: [],
    toasts: [],
    appliedFeedback: [],
    dialogEvents: []
  };
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    URL,
    structuredClone,
    AbortController,
    window,
    __kernelHarness: harness,
    __grader: grader,
    __requestLocalD1: async (input) => { harness.localInput=input;throw Error('D1 workspace is closed'); },
  });
  window.window = window;

  vm.runInContext(result.outputFiles[0].text, context, { filename: 'kernel-test-bundle.js' });
  const kernel = context.KernelBundle.createReviewKernel(context.__grader);
  // The content script creates the kernel at document_start and starts it after DOMContentLoaded.
  beforeStart?.(harness);
  await kernel.start();
  assert.equal(typeof harness.magicReview, 'function', 'kernel should register Magic Review callback');
  return { harness, kernel, context };
}

function emitStableL2Flow(harness, { currentId = CURRENT_L2_ID, stableId = STABLE_L1_ID, chunkId = 'chunk-1' } = {}) {
  harness.onFetchCurrentReviewAction = (bridge) => {
    bridge.emitCaptured(captured(currentId, 2, chunkId));
  };
  harness.onFetchReviewAction = (reviewActionId, bridge) => {
    if (reviewActionId === currentId) {
      bridge.emitCaptured(captured(currentId, 2, chunkId));
      return;
    }
    if (reviewActionId === stableId) {
      bridge.emitCaptured(captured(stableId, 1, chunkId));
      return;
    }
    bridge.emitCaptured(captured(reviewActionId, 0, chunkId));
  };
  harness.onFetchTranscriptionDiff = (payload, bridge) => {
    assert.equal(payload.reviewActionId, currentId);
    bridge.emitDiff({
      ok: true,
      currentReviewActionId: currentId,
      referenceReviewActionId: stableId,
      transcriptionChunkId: chunkId,
      capturedAt: '2026-07-08T00:00:03.000Z'
    });
  };
}

test('contract C-D1-2: Magic Review with store opt-in reads the L1/L2 pair and fails closed when the local workspace is closed',async()=>{
  const {harness}=await loadKernelHarness({storeD1:true,storedState:{settings:baseSettings('local')}});
  emitStableL2Flow(harness);await harness.magicReview();
  assert.equal(harness.localInput.input.original.actionId,STABLE_L1_ID);
  assert.equal(harness.localInput.input.current.actionId,CURRENT_L2_ID);
  assert.deepEqual(harness.backendCalls,[]);assert.deepEqual(harness.appliedFeedback,[]);
  assert.equal(harness.prefillCalls,0);assert.ok(harness.toasts.some(t=>t.isError&&t.message.includes('D1 workspace is closed')));
});

test('contract C-GRADE-2: Magic Review generates feedback while grading is pending and applies grades after comments', async () => {
  const ready = Promise.withResolvers();
  let prepared;
  let applied;
  let harness;
  ({ harness } = await loadKernelHarness({ grader: {
    async available() { return true; },
    async prepare(runId, snapshot) { prepared = snapshot; await ready.promise; },
    async apply(runId, snapshot) { assert.equal(harness.appliedFeedback.length, 1); applied = snapshot; },
    cancel() {}
  } }));
  emitStableL2Flow(harness);
  const magic = harness.magicReview();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.backendCalls[0].type, 'generate');
  assert.equal(harness.appliedFeedback.length, 0);
  ready.resolve();
  await magic;
  assert.equal(prepared.original.actionId, STABLE_L1_ID);
  assert.equal(prepared.current.actionId, CURRENT_L2_ID);
  assert.deepEqual(prepared.original, harness.backendCalls[0].args.original);
  assert.deepEqual(prepared.current, harness.backendCalls[0].args.current);
  assert.deepEqual(applied, prepared);
  assert.equal(harness.toasts.some(toast => toast.isError), false);
});

test('contract C-STALE-1: Magic Review rejects navigation while the baseline is being fetched', async () => {
  const { harness, context } = await loadKernelHarness();
  emitStableL2Flow(harness);
  const fetchAction = harness.onFetchReviewAction;
  harness.onFetchReviewAction = (id, bridge) => {
    fetchAction(id, bridge);
    if (id === STABLE_L1_ID) context.window.location.href += '&changed=true';
  };
  await harness.magicReview();
  assert.equal(harness.appliedFeedback.length, 0);
  assert.equal(harness.toasts.some(toast => toast.isError && /review changed/i.test(toast.message)), true);
});

test('contract C-GRADE-2: failed grading prevents feedback application and reports the failure', async () => {
  const { harness } = await loadKernelHarness({ grader: {
    async available() { return true; },
    async prepare() { throw new Error('grading backend unavailable'); },
    async apply() { assert.fail('failed grades must not apply'); },
    cancel() {}
  } });
  emitStableL2Flow(harness);
  await harness.magicReview();
  assert.equal(harness.appliedFeedback.length, 0);
  assert.equal(harness.toasts.some(toast => toast.isError && /grading backend unavailable/.test(toast.message)), true);
});

test('contract C-STALE-1: a fresh snapshot changed during generation rejects both comments and grades', async () => {
  const { harness } = await loadKernelHarness({ grader: {
    async available() { return true; },
    async prepare() {},
    async apply() { assert.fail('stale grades must not apply'); },
    cancel() {}
  } });
  emitStableL2Flow(harness);
  harness.onGenerate = () => {
    const fetchAction = harness.onFetchReviewAction;
    harness.onFetchReviewAction = (id, bridge) => {
      if (id !== CURRENT_L2_ID) return fetchAction(id, bridge);
      const changed = captured(CURRENT_L2_ID, 2);
      changed.normalized.annotations[0].content = 'Edited while generating';
      bridge.emitCaptured(changed);
    };
  };
  await harness.magicReview();
  assert.equal(harness.appliedFeedback.length, 0);
  assert.equal(harness.toasts.some(toast => toast.isError && /review changed/i.test(toast.message)), true);
});

test('contract C-GRADE-2: interactive refresh replaces failed grading and finalization waits for the replacement', async () => {
  const ready = Promise.withResolvers();
  let preparation = 0;
  let applied = false;
  const { harness } = await loadKernelHarness({
    storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') },
    grader: {
      async available() { return true; },
      async prepare() {
        preparation += 1;
        if (preparation === 1) throw new Error('first grading failed');
        await ready.promise;
      },
      async apply() { assert.equal(harness.appliedFeedback.length, 1); applied = true; },
      cancel() {}
    }
  });
  emitStableL2Flow(harness);
  await harness.magicReview();
  await harness.dialogCallbacks.onRefresh();
  harness.finalizeResult = { categoryFeedback: [{ category: 'Word Accuracy', note: 'Refreshed feedback' }] };
  const finalize = harness.dialogCallbacks.onFinalize('apply');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.appliedFeedback.length, 0);
  ready.resolve();
  await finalize;
  assert.equal(applied, true);
  assert.equal(harness.dialogEvents.at(-1).type, 'close');
});

test('contract C-STALE-1: closing an interactive review while finalization awaits grades prevents application', async () => {
  const ready = Promise.withResolvers();
  const { harness } = await loadKernelHarness({
    storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') },
    grader: {
      async available() { return true; },
      async prepare() { await ready.promise; },
      async apply() { assert.fail('closed review must not apply grades'); },
      cancel() { ready.reject(new Error('cancelled')); }
    }
  });
  emitStableL2Flow(harness);
  await harness.magicReview();
  harness.finalizeResult = { categoryFeedback: [{ category: 'Word Accuracy', note: 'Do not apply' }] };
  const finalize = harness.dialogCallbacks.onFinalize('skip');
  await new Promise(resolve => setImmediate(resolve));
  harness.dialogCallbacks.onClose();
  await finalize;
  assert.equal(harness.appliedFeedback.length, 0);
  assert.equal(harness.toasts.some(toast => !toast.isError && /Applied feedback/.test(toast.message)), false);
});

test('contract C-BASE-1: Magic Review discovers current L2 without a URL reviewActionId and ignores stale stored state', async () => {
  const { harness } = await loadKernelHarness({
    href: 'https://dashboard.babel.audio/review',
    storedState: {
      sessions: { [STORED_STALE_ID]: storedSession(STORED_STALE_ID, 1) },
      selectedSessionId: STORED_STALE_ID,
      settings: baseSettings('fast')
    }
  });
  emitStableL2Flow(harness);

  await harness.magicReview();


  assert.equal(harness.backendCalls.length, 1);
  assert.equal(harness.backendCalls[0].type, 'generate');
  assert.equal(harness.backendCalls[0].args.reviewActionId, CURRENT_L2_ID);
  assert.equal(harness.backendCalls[0].args.current.actionId, CURRENT_L2_ID);
  assert.equal(harness.backendCalls[0].args.original.actionId, STABLE_L1_ID);
});

test('contract C-SETTINGS-1: captures preserve options changes after startup clears legacy review snapshots', async () => {
  const { harness, context } = await loadKernelHarness({
    storedState: {
      sessions: { [STORED_STALE_ID]: storedSession(STORED_STALE_ID, 1) },
      selectedSessionId: STORED_STALE_ID,
      settings: baseSettings('fast')
    }
  });
  assert.deepEqual(Object.keys(harness.storedState.sessions), []);
  assert.equal(harness.storedState.selectedSessionId, '');
  const startupWrites = harness.savedStates.length;
  const optionsSettings = { ...baseSettings('interactive'), backendBaseUrl: 'https://updated.test' };
  harness.storedState = { ...harness.storedState, settings: optionsSettings };

  const timers = new Map();
  let nextTimerId = 0;
  context.window.setTimeout = (callback) => {
    const id = ++nextTimerId;
    timers.set(id, callback);
    return id;
  };
  context.window.clearTimeout = (id) => timers.delete(id);
  emitStableL2Flow(harness);
  await harness.magicReview();
  for (const callback of timers.values()) {
    callback();
  }

  assert.equal(harness.appliedFeedback[0][0].category, 'Word Accuracy');
  assert.equal(harness.savedStates.length, startupWrites, 'network captures must not write storage');
  assert.equal(harness.storedState.settings, optionsSettings, 'captures must not overwrite newer options settings');
});

test('contract C-BASE-1: Magic Review recomputes live current review state on every click in one runtime', async () => {
  const { harness } = await loadKernelHarness({
    href: 'https://dashboard.babel.audio/review',
    storedState: {
      sessions: { [STORED_STALE_ID]: storedSession(STORED_STALE_ID, 2) },
      selectedSessionId: STORED_STALE_ID,
      settings: baseSettings('fast')
    }
  });
  const currentChunks = new Map([
    [CURRENT_L2_ID, 'chunk-first'],
    [SECOND_CURRENT_L2_ID, 'chunk-second']
  ]);
  let currentId = CURRENT_L2_ID;

  harness.onFetchCurrentReviewAction = (bridge) => {
    bridge.emitCaptured(captured(currentId, 2, currentChunks.get(currentId)));
  };
  harness.onFetchReviewAction = (reviewActionId, bridge) => {
    if (currentChunks.has(reviewActionId)) {
      bridge.emitCaptured(captured(reviewActionId, 2, currentChunks.get(reviewActionId)));
      return;
    }
    if (reviewActionId === STABLE_L1_ID) {
      bridge.emitCaptured(captured(STABLE_L1_ID, 1));
      return;
    }
    bridge.emitCaptured(captured(reviewActionId, 0));
  };
  harness.onFetchTranscriptionDiff = (payload, bridge) => {
    assert.ok(currentChunks.has(payload.reviewActionId), 'diff should be fetched for the live current review action');
    bridge.emitDiff({
      ok: true,
      currentReviewActionId: payload.reviewActionId,
      referenceReviewActionId: STABLE_L1_ID,
      transcriptionChunkId: currentChunks.get(payload.reviewActionId),
      capturedAt: '2026-07-08T00:00:03.000Z'
    });
  };

  await harness.magicReview();
  currentId = SECOND_CURRENT_L2_ID;
  await harness.magicReview();


  const generateCalls = harness.backendCalls.filter((call) => call.type === 'generate');
  assert.equal(generateCalls.length, 2);
  assert.deepEqual(
    generateCalls.map((call) => call.args.reviewActionId),
    [CURRENT_L2_ID, SECOND_CURRENT_L2_ID]
  );
  assert.deepEqual(
    generateCalls.map((call) => call.args.current.actionId),
    [CURRENT_L2_ID, SECOND_CURRENT_L2_ID]
  );
  assert.deepEqual(
    generateCalls.map((call) => call.args.original.actionId),
    [STABLE_L1_ID, STABLE_L1_ID]
  );
  assert.equal(
    generateCalls.some(
      (call) =>
        call.args.reviewActionId === STORED_STALE_ID ||
        call.args.current.actionId === STORED_STALE_ID ||
        call.args.original.actionId === STORED_STALE_ID
    ),
    false
  );
});

test('fast Magic Review refreshes the stable L1 original before backend generation', async () => {
  const { harness } = await loadKernelHarness({
    storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('fast') }
  });
  emitStableL2Flow(harness);

  await harness.magicReview();

  const generateCall = harness.backendCalls.find((call) => call.type === 'generate');
  assert.ok(generateCall, 'backend generation should run after the stable baseline is fetched');
  assert.equal(generateCall.args.reviewActionId, CURRENT_L2_ID);
  assert.equal(generateCall.args.original.actionId, STABLE_L1_ID);
  assert.equal(generateCall.args.original.actionLevel, 1);
  assert.equal(generateCall.args.current.actionId, CURRENT_L2_ID);
  assert.equal(generateCall.args.current.actionLevel, 2);
  assert.equal(harness.toasts.some((toast) => toast.isError), false);
});

test('contract C-BASE-1: interactive Magic Review sends L1-as-original and never promotes a non-L1 current capture to original', async () => {
  const { harness } = await loadKernelHarness({
    storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') }
  });
  emitStableL2Flow(harness);

  await harness.magicReview();

  const sessionCall = harness.backendCalls.find((call) => call.type === 'createReviewSession');
  assert.ok(sessionCall, 'interactive session creation should run');
  assert.equal(sessionCall.args.reviewActionId, CURRENT_L2_ID);
  assert.equal(sessionCall.args.current.actionId, CURRENT_L2_ID);
  assert.equal(sessionCall.args.current.actionLevel, 2);
  assert.equal(sessionCall.args.original.actionId, STABLE_L1_ID);
  assert.equal(sessionCall.args.original.actionLevel, 1);
  assert.notEqual(sessionCall.args.original.actionId, sessionCall.args.current.actionId);
  assert.equal(harness.appliedFeedback.length, 0, 'interactive review waits for finalization');
  const feedback = [{ category: 'Word Accuracy', rating: 'good', comment: 'Final interactive feedback.' }];
  harness.finalizeResult = { categoryFeedback: feedback };
  const storageWrites = harness.savedStates.length;
  await harness.dialogCallbacks.onFinalize('apply');
  assert.deepEqual(harness.appliedFeedback, [feedback]);
  assert.equal(harness.dialogEvents.at(-1).type, 'close');
  assert.equal(harness.savedStates.length, storageWrites, 'finalized feedback is applied directly without a storage handoff');
  assert.equal(harness.toasts.some((toast) => toast.isError), false);
});

test('Magic Review does not promote incidental L1 captures to the current review', async () => {
  const { harness } = await loadKernelHarness({
    href: 'https://dashboard.babel.audio/review',
    storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') }
  });

  harness.onFetchCurrentReviewAction = (bridge) => {
    bridge.emitCaptured(captured(CURRENT_L2_ID, 2));
  };
  harness.onFetchReviewAction = (reviewActionId, bridge) => {
    if (reviewActionId === CURRENT_L2_ID) {
      bridge.emitCaptured(captured(CURRENT_L2_ID, 2));
      bridge.emitCaptured(captured(STABLE_L1_ID, 1));
      return;
    }
    if (reviewActionId === STABLE_L1_ID) {
      bridge.emitCaptured(captured(STABLE_L1_ID, 1));
      return;
    }
    bridge.emitCaptured(captured(reviewActionId, 0));
  };
  harness.onFetchTranscriptionDiff = (payload, bridge) => {
    assert.equal(payload.reviewActionId, CURRENT_L2_ID);
    bridge.emitDiff({
      ok: true,
      currentReviewActionId: CURRENT_L2_ID,
      referenceReviewActionId: STABLE_L1_ID,
      transcriptionChunkId: 'chunk-1',
      capturedAt: '2026-07-08T00:00:03.000Z'
    });
  };

  await harness.magicReview();

  const sessionCall = harness.backendCalls.find((call) => call.type === 'createReviewSession');
  assert.ok(sessionCall, 'interactive session creation should run');
  assert.equal(sessionCall.args.reviewActionId, CURRENT_L2_ID);
  assert.equal(sessionCall.args.current.actionId, CURRENT_L2_ID);
  assert.equal(sessionCall.args.current.actionLevel, 2);
  assert.equal(sessionCall.args.original.actionId, STABLE_L1_ID);
  assert.equal(sessionCall.args.original.actionLevel, 1);
});

test('a queue claim captured while the page loads, before start() subscribes, is not needed: Magic Review rediscovers the claimed task', async () => {
  const { harness } = await loadKernelHarness({
    href: 'https://dashboard.babel.audio/transcription/RU-tx',
    beforeStart(harness) {
      // The page bridge runs from document_start; the kernel subscribes only after DOMContentLoaded and the settings read.
      harness.bridge.emitCaptured({ ...captured(CURRENT_L2_ID, 2), endpoint: 'claimNextReviewActionFromReviewQueue' });
    }
  });
  emitStableL2Flow(harness);

  await harness.magicReview();

  const commands = harness.commands.filter((command) => command.type !== 'inject');
  assert.equal(commands[0].type, 'fetchCurrentReviewAction');
  const generateCall = harness.backendCalls.find((call) => call.type === 'generate');
  assert.equal(generateCall.args.current.actionId, CURRENT_L2_ID);
  assert.equal(generateCall.args.original.actionId, STABLE_L1_ID);
  assert.equal(harness.toasts.some((toast) => toast.isError), false);
});

test('Magic Review re-discovers current L2 when runtime state already holds L1', async () => {
  const { harness } = await loadKernelHarness({
    href: 'https://dashboard.babel.audio/review',
    storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') }
  });
  harness.bridge.emitCaptured(captured(STABLE_L1_ID, 1));
  emitStableL2Flow(harness);

  await harness.magicReview();

  const commands = harness.commands.filter((command) => command.type !== 'inject');
  assert.equal(commands[0].type, 'fetchCurrentReviewAction');
  assert.equal(commands[1].type, 'fetchReviewAction');
  assert.equal(commands[1].reviewActionId, CURRENT_L2_ID);

  const sessionCall = harness.backendCalls.find((call) => call.type === 'createReviewSession');
  assert.ok(sessionCall, 'interactive session creation should run');
  assert.equal(sessionCall.args.reviewActionId, CURRENT_L2_ID);
  assert.equal(sessionCall.args.current.actionId, CURRENT_L2_ID);
  assert.equal(sessionCall.args.original.actionId, STABLE_L1_ID);
});

async function loadPageBridgeHarness({ resourceUrls = [] } = {}) {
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
  const document = { currentScript: { dataset: {} }, querySelectorAll: () => [] };
  class FakeXMLHttpRequest {
    open() {}
    send() {}
    addEventListener() {}
  }
  const window = {
    __babelReviewPageBridgeInstalled: false,
    location: { href: 'https://dashboard.babel.audio/review' },
    postMessage(message) { messages.push(message); },
    addEventListener(type, listener) { listeners.set(type, listener); },
    fetch: async (url, init) => {
      const urlText = String(url);
      fetchCalls.push({ url: urlText, init });
      if (urlText.includes('transcriptions.getReviewActionsForChunk')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return [
              {
                result: {
                  data: {
                    json: [
                      { id: UNREVIEWED_L0_ID, level: 0 },
                      { id: '44444444-4444-4444-8444-444444444444', level: 2 },
                      { id: STABLE_L1_ID, level: '1' }
                    ]
                  }
                }
              }
            ];
          }
        };
      }
      if (urlText.includes('transcriptions.getReviewActionDataById')) {
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify([{ result: { data: { json: action(CURRENT_L2_ID, 2) } } }]);
          }
        };
      }
      if (urlText.includes('transcriptions.getTranscriptionDiff')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return [{ result: { data: { json: { diff: [] } } } }];
          }
        };
      }
      throw new Error(`unexpected fetch: ${urlText}`);
    }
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
    performance
  });

  vm.runInContext(result.outputFiles[0].text, context, { filename: 'page-bridge-test-bundle.js' });
  return { messages, listeners, fetchCalls, window };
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

async function flushBridgeWork(messages) {
  await flushBridgeMessage(messages, 'transcription-diff-fetched');
}

test('page bridge discovers current L2 from live getReviewActionsForChunk input and fetches its data', async () => {
  const reviewActionsInput = {
    0: {
      json: {
        reviewActionId: CURRENT_L2_ID
      }
    }
  };
  const reviewActionsUrl = `/api/trpc/transcriptions.getReviewActionsForChunk?batch=1&input=${encodeURIComponent(
    JSON.stringify(reviewActionsInput)
  )}`;
  const { messages, listeners, fetchCalls, window } = await loadPageBridgeHarness({
    resourceUrls: [reviewActionsUrl]
  });
  const messageHandler = listeners.get('message');
  assert.equal(typeof messageHandler, 'function', 'page bridge should install the command listener');

  messageHandler({
    source: window,
    data: {
      source: 'babel-review-overlay',
      type: 'fetch-current-review-action-data'
    }
  });
  await flushBridgeMessage(messages, 'review-action-captured');

  const dataCall = fetchCalls.find((call) => call.url.includes('transcriptions.getReviewActionDataById'));
  assert.ok(dataCall, 'bridge should auto-fetch current review action data after discovering the live L2 ID');
  assert.equal(dataCall.init.method, 'POST');
  const dataInput = JSON.parse(dataCall.init.body);
  assert.equal(dataInput['0'].json.reviewActionId, CURRENT_L2_ID);

  const event = messages.find((message) => message.type === 'review-action-captured');
  assert.equal(event.payload.ok, true);
  assert.equal(event.payload.extractedReviewActionId, CURRENT_L2_ID);
  assert.equal(event.payload.autoFetch, true);
  assert.equal(event.payload.triggeredByEndpoint, 'page-context');
});
test('contract C-BASE-1: page bridge stable-base discovery selects level 1 rather than L0 or minimum level', async () => {
  const { messages, listeners, fetchCalls, window } = await loadPageBridgeHarness();
  const messageHandler = listeners.get('message');
  assert.equal(typeof messageHandler, 'function', 'page bridge should install the command listener');

  messageHandler({
    source: window,
    data: {
      source: 'babel-review-overlay',
      type: 'fetch-transcription-diff',
      reviewActionId: CURRENT_L2_ID
    }
  });
  await flushBridgeWork(messages);

  const reviewActionsCall = fetchCalls.find((call) => call.url.includes('transcriptions.getReviewActionsForChunk'));
  assert.ok(reviewActionsCall, 'bridge should ask Babel for actions related to the current L2 review action');
  const reviewActionsUrl = new URL(reviewActionsCall.url, 'https://dashboard.babel.audio');
  const reviewActionsInput = JSON.parse(reviewActionsUrl.searchParams.get('input'));
  assert.deepEqual(reviewActionsInput['0'].json, { reviewActionId: CURRENT_L2_ID });

  const diffCall = fetchCalls.find((call) => call.url.includes('transcriptions.getTranscriptionDiff'));
  assert.ok(diffCall, 'bridge should fetch a transcription diff after discovering the stable base');
  const diffUrl = new URL(diffCall.url, 'https://dashboard.babel.audio');
  const diffInput = JSON.parse(diffUrl.searchParams.get('input'));
  assert.equal(diffInput['0'].json.currentReviewActionId, CURRENT_L2_ID);
  assert.equal(diffInput['0'].json.referenceReviewActionId, STABLE_L1_ID);
  assert.notEqual(diffInput['0'].json.referenceReviewActionId, UNREVIEWED_L0_ID);

  const event = messages.find((message) => message.type === 'transcription-diff-fetched');
  assert.equal(event.payload.ok, true);
  assert.equal(event.payload.currentReviewActionId, CURRENT_L2_ID);
  assert.equal(event.payload.referenceReviewActionId, STABLE_L1_ID);
});

test('Grader snapshot refreshes the actual pair independently of Magic Review and returns detached data', async () => {
  const { harness, kernel } = await loadKernelHarness();
  emitStableL2Flow(harness);
  const first = await kernel.getGradingSnapshot();
  assert.equal(first.original.actionId, STABLE_L1_ID);
  assert.equal(first.current.actionId, CURRENT_L2_ID);
  first.current.annotations[0].content = 'Caller mutation';
  const second = await kernel.getGradingSnapshot();
  assert.equal(second.current.annotations[0].content, 'content-2');
  assert.equal(harness.backendCalls.length, 0);
  assert.equal(harness.appliedFeedback.length, 0);
});

test('contract C-BASE-1: L0 references are rejected instead of being graded as a stable L1 baseline', async () => {
  const { harness, kernel } = await loadKernelHarness();
  emitStableL2Flow(harness);
  const fetch = harness.onFetchReviewAction;
  harness.onFetchReviewAction = (id, bridge) => {
    if (id === STABLE_L1_ID) bridge.emitCaptured(captured(id, 0));
    else fetch(id, bridge);
  };
  await assert.rejects(kernel.getGradingSnapshot());
  assert.equal(harness.backendCalls.length, 0);
});

test('contract C-COMMENTS-1: failed comment autosave blocks finalization and successful retry sends the retained comments', async () => {
  const { harness } = await loadKernelHarness({ storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') } });
  emitStableL2Flow(harness);
  await harness.magicReview();
  harness.dialogCallbacks.onSessionCommentChange('Do not lose this note.');
  harness.onSaveComments = async () => { throw new Error('Comments offline'); };
  await harness.dialogCallbacks.onFinalize('apply');
  assert.equal(harness.backendCalls.some(call => call.type === 'finalizeReviewSession'), false);
  assert.equal(harness.appliedFeedback.length, 0);
  assert.ok(harness.toasts.some(toast => /Comments offline/.test(toast.message)));
  harness.onSaveComments = async args => {
    assert.equal(args.sessionComment, 'Do not lose this note.');
    return { sessionId: 'session-1', reviewActionId: CURRENT_L2_ID, cards: [], comments: { sessionComment: args.sessionComment, cardComments: args.cardComments } };
  };
  harness.finalizeResult = { categoryFeedback: [{ category: 'Word Accuracy', note: 'Retried feedback' }] };
  await harness.dialogCallbacks.onFinalize('apply');
  assert.equal(harness.appliedFeedback.length, 1);
});

for (const operation of ['suggestions', 'template']) {
  test(`contract C-STALE-1: late ${operation} response cannot resurrect a closed interactive session`, async () => {
    const { harness } = await loadKernelHarness({ storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') } });
    emitStableL2Flow(harness);
    await harness.magicReview();
    const response = Promise.withResolvers();
    const started = Promise.withResolvers();
    const backend = async () => { started.resolve(); return response.promise; };
    harness.onSuggestions = backend;
    harness.onTemplateMatch = backend;
    const pending = operation === 'suggestions'
      ? harness.dialogCallbacks.onGenerateSuggestions()
      : harness.dialogCallbacks.onTemplateSelect('card-1', 'template-1');
    await started.promise;
    harness.dialogCallbacks.onClose();
    const renders = harness.dialogEvents.filter(event => event.type === 'renderSession').length;
    response.resolve({ sessionId: 'session-1', reviewActionId: CURRENT_L2_ID, cards: [], comments: { sessionComment: '', cardComments: {} }, suggestions: [] });
    await pending;
    assert.equal(harness.dialogEvents.filter(event => event.type === 'renderSession').length, renders);
    assert.equal(harness.dialogOpen, false);
    assert.equal(harness.appliedFeedback.length, 0);
  });
}

test('Grader snapshot re-discovers same-route task changes without relying on an earlier capture', async () => {
  const { harness, kernel } = await loadKernelHarness({ href: 'https://dashboard.babel.audio/review' });
  emitStableL2Flow(harness);
  const first = await kernel.getGradingSnapshot();
  assert.equal(first.reviewActionId, CURRENT_L2_ID);
  emitStableL2Flow(harness, { currentId: SECOND_CURRENT_L2_ID });
  const second = await kernel.getGradingSnapshot();
  assert.equal(second.reviewActionId, SECOND_CURRENT_L2_ID);
  assert.equal(second.current.actionId, SECOND_CURRENT_L2_ID);
  assert.equal(second.original.actionId, STABLE_L1_ID);
});

test('contract C-STALE-1: late unrelated current and L1 captures do not replace the active comparison', async () => {
  const { harness } = await loadKernelHarness();
  emitStableL2Flow(harness);
  harness.onGenerate = async () => {
    harness.bridge.emitCaptured(captured(SECOND_CURRENT_L2_ID, 2));
    harness.bridge.emitCaptured(captured(STORED_STALE_ID, 1));
  };
  await harness.magicReview();
  assert.equal(harness.appliedFeedback.length, 1);
  assert.equal(harness.toasts.some(toast => toast.isError), false);
});

function sessionWithComments(sessionComment = '', cardComments = {}) {
  return { sessionId: 'session-1', reviewActionId: CURRENT_L2_ID, cards: [], comments: { sessionComment, cardComments }, suggestions: [] };
}

test('contract C-COMMENTS-1: a suggestion decision keeps comment edits that were not autosaved yet', async () => {
  const { harness } = await loadKernelHarness({ storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') } });
  emitStableL2Flow(harness);
  await harness.magicReview();
  const saved = [];
  harness.onSaveComments = async args => { saved.push(args.sessionComment); return sessionWithComments(args.sessionComment, args.cardComments); };
  harness.onDecide = async () => sessionWithComments();
  harness.dialogCallbacks.onSessionCommentChange('Typed right before approving.');
  await harness.dialogCallbacks.onSuggestionDecision('proposal-1', 'approved');
  const rendered = harness.dialogEvents.filter(event => event.type === 'renderSession').at(-1);
  assert.equal(rendered.session.comments.sessionComment, 'Typed right before approving.');
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.deepEqual(saved, ['Typed right before approving.']);
});

test('contract C-TEMPLATE-1: refreshing the review clears a template search the old session left loading', async () => {
  const { harness } = await loadKernelHarness({ storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') } });
  emitStableL2Flow(harness);
  await harness.magicReview();
  harness.onSearchTemplates = () => new Promise(() => {});
  harness.dialogCallbacks.onTemplateSearch('card-1', 'filler words');
  await harness.dialogCallbacks.onRefresh();
  const searchEvents = harness.dialogEvents.filter(event => event.cardId === 'card-1');
  assert.equal(searchEvents.at(-1).type, 'clearTemplateSearchState');
});

test('contract C-TEMPLATE-1: a template search started before removing a match cannot answer the next search', async () => {
  const { harness } = await loadKernelHarness({ storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') } });
  emitStableL2Flow(harness);
  await harness.magicReview();
  const searches = [];
  harness.onSearchTemplates = args => {
    const search = Promise.withResolvers();
    searches.push({ query: args.query, ...search });
    return search.promise;
  };
  harness.onTemplateClear = async () => sessionWithComments();
  const debounce = () => new Promise(resolve => setTimeout(resolve, 320));
  harness.dialogCallbacks.onTemplateSearch('card-1', 'first query');
  await debounce();
  await harness.dialogCallbacks.onTemplateClear('card-1');
  harness.dialogCallbacks.onTemplateSearch('card-1', 'second query');
  await debounce();
  assert.deepEqual(searches.map(search => search.query), ['first query', 'second query']);
  searches[1].resolve({ results: [{ id: 'template-second' }] });
  await new Promise(resolve => setImmediate(resolve));
  searches[0].resolve({ results: [{ id: 'template-first' }] });
  await new Promise(resolve => setImmediate(resolve));
  const last = harness.dialogEvents.filter(event => event.cardId === 'card-1').at(-1);
  assert.deepEqual(last.state.results.map(result => result.id), ['template-second']);
});

test('contract C-STALE-1: a late transcript diff of another review is never sent with the current review', async () => {
  const { harness } = await loadKernelHarness({ storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') } });
  emitStableL2Flow(harness);
  const fetchAction = harness.onFetchReviewAction;
  harness.onFetchReviewAction = (reviewActionId, bridge) => {
    if (reviewActionId === STABLE_L1_ID) {
      bridge.emitDiff({ ok: true, currentReviewActionId: SECOND_CURRENT_L2_ID, referenceReviewActionId: STORED_STALE_ID, capturedAt: '2026-07-08T00:00:04.000Z' });
    }
    fetchAction(reviewActionId, bridge);
  };
  await harness.magicReview();
  const created = harness.backendCalls.find(call => call.type === 'createReviewSession');
  assert.equal(created.args.babelDiff.currentReviewActionId, CURRENT_L2_ID);
});

test('contract C-COMMENTS-1: navigating to another task saves comment edits still waiting for autosave', async () => {
  const { harness, kernel, context } = await loadKernelHarness({ storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') } });
  emitStableL2Flow(harness);
  await harness.magicReview();
  const saved = [];
  harness.onSaveComments = async args => { saved.push(args.sessionComment); return sessionWithComments(args.sessionComment, args.cardComments); };
  harness.dialogCallbacks.onSessionCommentChange('Written just before the next task.');
  context.window.location.href = `https://dashboard.babel.audio/review?reviewActionId=${SECOND_CURRENT_L2_ID}`;
  kernel.ensureMagicButton();
  assert.equal(harness.dialogOpen, false);
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.deepEqual(saved, ['Written just before the next task.']);
});

test('contract C-COMMENTS-1: claiming the next task in place closes the previous review dialog and saves its pending comments', async () => {
  const { harness } = await loadKernelHarness({
    href: 'https://dashboard.babel.audio/review',
    storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('interactive') }
  });
  emitStableL2Flow(harness);
  await harness.magicReview();
  assert.equal(harness.dialogOpen, true);
  const saved = [];
  harness.onSaveComments = async args => { saved.push(args.sessionComment); return sessionWithComments(args.sessionComment, args.cardComments); };
  harness.dialogCallbacks.onSessionCommentChange('Note for the finished task.');
  harness.bridge.emitCaptured(captured(SECOND_CURRENT_L2_ID, 2));
  assert.equal(harness.dialogOpen, false);
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.deepEqual(saved, ['Note for the finished task.']);
});

test('contract C-BACKEND-3: session requests stay on the backend that created the session instead of failing over', async () => {
  // Sessions live on one backend; a fallback answers "not found" and hides the real failure.
  const settings = { ...baseSettings('interactive'), backendBaseUrlFallbacks: ['https://backup.test'] };
  const { harness } = await loadKernelHarness({ storedState: { sessions: {}, selectedSessionId: '', settings } });
  emitStableL2Flow(harness);
  await harness.magicReview();
  assert.equal(harness.backendCalls.find(call => call.type === 'createReviewSession').args.backendBaseUrl, 'https://reviewgen.test');
  const targets = [];
  const target = args => targets.push({ backendBaseUrl: args.backendBaseUrl, backendBaseUrlFallbacks: [...args.backendBaseUrlFallbacks] });
  harness.onSaveComments = async args => { target(args); return sessionWithComments(args.sessionComment, args.cardComments); };
  harness.onDecide = async args => { target(args); return sessionWithComments('Note.'); };
  harness.onSuggestions = async args => { target(args); return sessionWithComments('Note.'); };
  harness.onTemplateMatch = async args => { target(args); return sessionWithComments('Note.'); };
  harness.onTemplateClear = async args => { target(args); return sessionWithComments('Note.'); };
  harness.dialogCallbacks.onSessionCommentChange('Note.');
  await harness.dialogCallbacks.onSuggestionDecision('proposal-1', 'approved');
  await harness.dialogCallbacks.onGenerateSuggestions();
  // Matched template IDs must exist on the session's backend, so the search asks that backend too.
  const searched = Promise.withResolvers();
  harness.onSearchTemplates = async args => { target(args); searched.resolve(); return { query: args.query, results: [] }; };
  harness.dialogCallbacks.onTemplateSearch('card-1', 'speaker');
  await searched.promise;
  await harness.dialogCallbacks.onTemplateSelect('card-1', 'template-1');
  await harness.dialogCallbacks.onTemplateClear('card-1');
  harness.finalizeResult = { categoryFeedback: [{ category: 'Word Accuracy', note: 'Final' }] };
  await harness.dialogCallbacks.onFinalize('apply');
  target(harness.backendCalls.find(call => call.type === 'finalizeReviewSession').args);
  assert.equal(harness.appliedFeedback.length, 1);
  assert.equal(targets.length, 7);
  for (const sent of targets) {
    assert.deepEqual(sent, { backendBaseUrl: 'https://reviewgen.test', backendBaseUrlFallbacks: [] });
  }
});

test('contract C-SETTINGS-1: settings saved on the options page apply to an already open review tab', async () => {
  const { harness } = await loadKernelHarness({ storedState: { sessions: {}, selectedSessionId: '', settings: baseSettings('fast') } });
  assert.equal(harness.settingsListeners?.length, 1, 'the kernel should follow settings changes');
  for (const listener of harness.settingsListeners) {
    listener({ ...baseSettings('interactive'), backendBaseUrl: 'https://updated.test' });
  }
  emitStableL2Flow(harness);
  await harness.magicReview();
  assert.equal(harness.backendCalls.some(call => call.type === 'generate'), false);
  assert.equal(harness.backendCalls.find(call => call.type === 'createReviewSession')?.args.backendBaseUrl, 'https://updated.test');
});
