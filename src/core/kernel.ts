import {D1_CAN_OPT_IN, usesLocalD1} from './local-d1';
import { gradingSnapshotKey } from '@nominy/babel-babel-runtime';
import { DEFAULT_SETTINGS, RUNTIME_POLICY } from './runtime-config';
import { errorMessage } from './error-message';
import {
  createReviewSession,
  decideReviewSessionSuggestion,
  finalizeReviewSession,
  generate,
  generateReviewSessionSuggestions,
  searchReviewTemplates,
  clearReviewSessionCardTemplateMatch,
  saveReviewSessionComments,
  submitTranscriptReviewActionAnalytics,
  updateReviewSessionCardTemplateMatch
} from './backend-client';
import { clearLegacyReviewSnapshots, loadSettings, onSettingsChanged } from './storage';
import type { BackendTarget } from './backend-client';
import type {
  BabelDiffPayload,
  CapturedNetworkEntry,
  GeneratedReviewResponse,
  GraderAddon,
  GradingSnapshot,
  NormalizedReviewAction,
  ReviewKernel,
  ReviewSessionComments,
  ReviewSessionData,
  TemplateSearchResult
} from './types';
import { extractNormalizedFromEntry } from '../parsers/review-action-parser';
import { createPageBridgeService } from '../services/page-bridge-service';
import { createReviewDialogService } from '../services/review-dialog-service';
import { createReviewFormService } from '../services/review-form-service';

interface CaptureWaiter {
  actionId: string;
  accept?: (action: NormalizedReviewAction, entry: CapturedNetworkEntry) => boolean;
  resolve: (actionId: string) => void;
  reject: (error: Error) => void;
  timer: number;
}

interface DiffWaiter {
  actionId: string;
  resolve: (payload: BabelDiffPayload) => void;
  reject: (error: Error) => void;
  timer: number;
}
type PendingBaselineFetch = {
  currentActionId: string;
  referenceActionId: string;
};

function isReviewActionId(value: string): boolean {
  return /^[0-9a-f-]{36}$/i.test(value);
}

function getReviewActionIdFromUrl(): string {
  try {
    const url = new URL(window.location.href);
    const raw = url.searchParams.get('reviewActionId') || '';
    return isReviewActionId(raw) ? raw : '';
  } catch {
    return '';
  }
}

function cloneComments(session: ReviewSessionData | null): {
  sessionComment: string;
  cardComments: Record<string, string>;
} {
  return {
    sessionComment: session?.comments?.sessionComment || '',
    cardComments: { ...(session?.comments?.cardComments || {}) }
  };
}

interface ReviewRun {
  id: string;
  revision: number;
  route: string;
  snapshot: GradingSnapshot;
  key: string;
  ready: Promise<void>;
  addonAvailable: boolean;
  error: Error | null;
}

export function createReviewKernel(grader?: GraderAddon): ReviewKernel {
  const bridge = createPageBridgeService();
  const form = createReviewFormService();
  const dialog = createReviewDialogService();

  const state = {
    reviewActionId: '',
    original: null as NormalizedReviewAction | null,
    current: null as NormalizedReviewAction | null,
    lastAiReview: null as GeneratedReviewResponse['llm'] | null,
    lastTranscriptionDiff: null as BabelDiffPayload | null,
    activeSession: null as ReviewSessionData | null,
    generating: false,
    settings: { ...DEFAULT_SETTINGS },
    captureWaiters: new Set<CaptureWaiter>(),
    diffWaiters: new Set<DiffWaiter>(),
    pendingBaselineFetch: null as PendingBaselineFetch | null
  };

  let commentSaveTimer = 0;
  let reviewRevision = 0;
  let localReview:AbortController|null=null;
  let settingsReady = !D1_CAN_OPT_IN;
  let activeRun: ReviewRun | null = null;
  let reviewRoute = window.location.href;
  let commentRevision = 0;
  let savedCommentRevision = 0;
  let commentSaveChain: Promise<void> = Promise.resolve();
  const templateSearchTimers = new Map<string, number>();
  const templateSearchRevisions = new Map<string, number>();
  // Never restarts, so a search dropped by a reset cannot match a later search's revision.
  let templateSearchSequence = 0;
  let sessionBackendBaseUrl = '';

  /** Configured backend plus fallbacks; built-in fallbacks are always tried last. */
  function backendTarget(): BackendTarget {
    const { backendBaseUrl, backendBaseUrlFallbacks } = state.settings;
    return { backendBaseUrl, backendBaseUrlFallbacks: [...backendBaseUrlFallbacks, ...DEFAULT_SETTINGS.backendBaseUrlFallbacks] };
  }

  /** Sessions exist only on the backend that created them, so their requests never fail over. */
  function sessionTarget(): BackendTarget {
    return { backendBaseUrl: sessionBackendBaseUrl, backendBaseUrlFallbacks: [] };
  }

  function cancelReviewRun(): void {
    localReview?.abort(new Error('The review changed.'));localReview=null;
    reviewRevision += 1;
    const run = activeRun;
    activeRun = null;
    if (run?.addonAvailable) grader?.cancel(run.id);
    if (run?.addonAvailable) form.setGradingStatus('Grading cancelled. Run Magic Review again.');
  }

  /** Ends the review session and its dialog; comment edits still waiting for autosave are saved first. */
  function closeSession(): void {
    void saveSessionCommentsNow().catch(error => {
      form.pushToast(`Comments were not saved: ${errorMessage(error)}`, true);
    });
    cancelReviewRun();
    updateActiveSession(null);
    dialog.close();
  }

  function checkRoute(): void {
    if (reviewRoute !== window.location.href) {
      reviewRoute = window.location.href;
      closeSession();
    }
  }

  function assertRun(run: ReviewRun): void {
    if (activeRun !== run || run.revision !== reviewRevision || run.route !== window.location.href
      || getLiveReviewActionId() !== run.snapshot.reviewActionId
      || !state.original || !state.current
      || gradingSnapshotKey(state.original, state.current) !== run.key) {
      throw new Error('The review changed. Refresh Magic Review before applying.');
    }
  }

  function beginReviewRun(actionId: string, revision: number, route: string): ReviewRun {
    const pair = requireBaseline();
    if (revision !== reviewRevision || route !== window.location.href
      || pair.actionId !== actionId || pair.current.actionId !== actionId) {
      throw new Error('The review changed. Run Magic Review again.');
    }
    const snapshot = { reviewActionId: actionId, original: structuredClone(pair.original), current: structuredClone(pair.current) };
    const run: ReviewRun = {
      id: `review-${Date.now()}-${revision}`, revision, route, snapshot,
      key: gradingSnapshotKey(snapshot.original, snapshot.current),
      ready: Promise.resolve(), addonAvailable: false, error: null
    };
    activeRun = run;
    if (grader) {
      form.setGradingStatus('Checking grading…');
      run.ready = (async () => {
        run.addonAvailable = await grader.available();
        assertRun(run);
        if (!run.addonAvailable) {
          form.setGradingStatus('Grading unavailable — comments only', true);
          return;
        }
        form.setGradingStatus('Generating grades…');
        await grader.prepare(run.id, snapshot);
        assertRun(run);
        form.setGradingStatus('Grades ready to apply');
      })().catch(error => {
        run.error = error instanceof Error ? error : new Error(String(error));
        if (activeRun === run && run.revision === reviewRevision && run.route === window.location.href) {
          form.setGradingStatus('Grading failed — retry Magic Review', true);
          if (dialog.isOpen()) dialog.setStatus(`Review Grader failed: ${run.error.message}`, true);
          form.setState('error', 'Retry');
          form.pushToast(`Review Grader failed: ${run.error.message}`, true);
        }
      });
    }
    return run;
  }

  async function prepareApplication(run: ReviewRun): Promise<GradingSnapshot> {
    assertRun(run);
    await run.ready;
    assertRun(run);
    if (run.error) throw run.error;
    if (!getReviewActionIdFromUrl()) {
      await captureCurrentReviewAction();
      assertRun(run);
    }
    await refetchReviewAction(run.snapshot.reviewActionId);
    await refreshStableOriginal(run.snapshot.reviewActionId);
    assertRun(run);
    return {
      reviewActionId: run.snapshot.reviewActionId,
      original: structuredClone(state.original as NormalizedReviewAction),
      current: structuredClone(state.current as NormalizedReviewAction)
    };
  }

  async function applyPreparedGrades(run: ReviewRun, snapshot: GradingSnapshot): Promise<void> {
    assertRun(run);
    if (run.addonAvailable) {
      form.setGradingStatus('Applying grades…');
      try {
        await grader?.apply(run.id, snapshot);
        assertRun(run);
        form.setGradingStatus('Grades applied');
      } catch (error) {
        if (activeRun === run) form.setGradingStatus('Grades not applied — retry Magic Review', true);
        throw error;
      }
    }
    assertRun(run);
  }

  function resetReviewSnapshot(): void {
    state.reviewActionId = '';
    state.original = null;
    state.current = null;
    state.lastAiReview = null;
    state.lastTranscriptionDiff = null;
    state.pendingBaselineFetch = null;
    updateActiveSession(null);
  }

  /** Registers a waiter that is dropped and rejected with `timeoutMessage` after the refresh timeout. */
  function addWaiter<W extends CaptureWaiter | DiffWaiter>(waiters: Set<W>, waiter: W, timeoutMessage: string): void {
    waiter.timer = window.setTimeout(() => {
      waiters.delete(waiter);
      waiter.reject(new Error(timeoutMessage));
    }, state.settings.refreshTimeoutMs);
    waiters.add(waiter);
  }

  function resolveCaptureWaiters(
    actionId: string,
    action: NormalizedReviewAction,
    entry: CapturedNetworkEntry
  ): void {
    for (const waiter of state.captureWaiters) {
      if ((!waiter.actionId || waiter.actionId === actionId) && (!waiter.accept || waiter.accept(action, entry))) {
        window.clearTimeout(waiter.timer);
        state.captureWaiters.delete(waiter);
        waiter.resolve(actionId);
      }
    }
  }

  function resolveDiffWaiters(actionId: string, payload: BabelDiffPayload | null, error?: Error): void {
    for (const waiter of state.diffWaiters) {
      if (waiter.actionId !== actionId) {
        continue;
      }
      window.clearTimeout(waiter.timer);
      state.diffWaiters.delete(waiter);
      if (error || !payload) {
        waiter.reject(error || new Error('Couldn\'t load the transcript changes.'));
      } else {
        waiter.resolve(payload);
      }
    }
  }

  function waitForCapture(
    actionId: string,
    accept?: (action: NormalizedReviewAction, entry: CapturedNetworkEntry) => boolean
  ): Promise<string> {
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    addWaiter(state.captureWaiters, { actionId, accept, resolve, reject, timer: 0 }, 'Couldn\'t load the latest review. Try again.');
    return promise;
  }

  /** Asks the page for the current (non-L1) review action and resolves with its ID once captured. */
  function captureCurrentReviewAction(): Promise<string> {
    const captured = waitForCapture('', action => Number(action.actionLevel) !== 1);
    bridge.fetchCurrentReviewAction();
    return captured;
  }

  function getLiveReviewActionId(): string {
    const urlActionId = getReviewActionIdFromUrl();
    if (urlActionId) {
      return urlActionId;
    }
    if (Number(state.current?.actionLevel) === 1) {
      return '';
    }
    return state.reviewActionId;
  }

  function handleCapturedEntry(entry: CapturedNetworkEntry): void {
    if (entry.endpoint === 'submitTranscriptReviewAction') {
      void submitAnalytics(entry);
    }

    const normalized = extractNormalizedFromEntry(entry);
    if (!normalized) {
      return;
    }

    const actionId = normalized.actionId || entry.extractedReviewActionId || '';
    if (!actionId) {
      return;
    }

    const pendingBaseline = state.pendingBaselineFetch;
    if (pendingBaseline?.referenceActionId === actionId) {
      if (!state.reviewActionId || state.reviewActionId === pendingBaseline.currentActionId) {
        state.reviewActionId = pendingBaseline.currentActionId;
        state.original = normalized;
      }
      resolveCaptureWaiters(actionId, normalized, entry);
      return;
    }

    const stableOriginal = Number(normalized.actionLevel) === 1;
    if (
      stableOriginal &&
      state.current &&
      state.current.actionId !== actionId &&
      Number(state.current.actionLevel) !== 1
    ) {
      if (state.original?.actionId === actionId) state.original = normalized;
      resolveCaptureWaiters(actionId, normalized, entry);
      return;
    }
    const liveActionId = getReviewActionIdFromUrl();
    if (!stableOriginal && liveActionId && actionId !== liveActionId) return;

    if (state.reviewActionId && state.reviewActionId !== actionId) {
      closeSession();
      state.reviewActionId = actionId;
      state.original = stableOriginal ? normalized : null;
      state.current = normalized;
      state.lastTranscriptionDiff = null;
    } else {
      state.reviewActionId = actionId;
      if (stableOriginal) {
        state.original = normalized;
      } else if (!state.original || state.original.actionId === actionId) {
        state.original = null;
      }
      state.current = normalized;
      state.lastTranscriptionDiff = null;
    }

    resolveCaptureWaiters(actionId, normalized, entry);
  }

  /** Asks the page to refetch a review action and waits until its capture arrives. */
  async function refetchReviewAction(actionId: string): Promise<void> {
    const captured = waitForCapture(actionId);
    bridge.fetchReviewAction(actionId);
    await captured;
  }

  async function ensureCurrentReviewActionId(): Promise<string> {
    const actionId = getLiveReviewActionId();
    return actionId || captureCurrentReviewAction();
  }

  async function refreshStableOriginal(actionId: string): Promise<void> {
    if (state.current?.actionId === actionId && Number(state.current.actionLevel) === 1) {
      state.original = state.current;
      return;
    }

    const { promise: diffLoaded, resolve, reject } = Promise.withResolvers<BabelDiffPayload>();
    addWaiter(state.diffWaiters, { actionId, resolve, reject, timer: 0 }, 'Couldn\'t load the transcript changes. Try again.');
    bridge.fetchTranscriptionDiff(actionId);
    const diff = await diffLoaded;
    // Only the diff this review waited for is kept; late diffs of other reviews are dropped.
    if (state.reviewActionId === actionId) {
      state.lastTranscriptionDiff = diff;
    }
    const referenceActionId = typeof diff.referenceReviewActionId === 'string' ? diff.referenceReviewActionId : '';
    if (!isReviewActionId(referenceActionId) || referenceActionId === actionId) {
      throw new Error('Couldn\'t find the original transcript. Reload the page.');
    }

    state.pendingBaselineFetch = { currentActionId: actionId, referenceActionId };
    try {
      await refetchReviewAction(referenceActionId);
    } finally {
      if (state.pendingBaselineFetch?.referenceActionId === referenceActionId) {
        state.pendingBaselineFetch = null;
      }
    }

    if (state.original?.actionId !== referenceActionId) {
      throw new Error('Couldn\'t read the original transcript. Reload the page.');
    }
  }

  async function submitAnalytics(entry: CapturedNetworkEntry): Promise<void> {
    if (!RUNTIME_POLICY.enableSubmitAnalytics || usesLocalD1(state.settings.workflowMode)) {
      return;
    }

    const actionId = entry.extractedReviewActionId || state.reviewActionId || getReviewActionIdFromUrl();
    if (!actionId || !state.original) {
      return;
    }

    const current = state.current || state.original;
    const inputBoxes = form.collectInputBoxesSnapshot();

    try {
      await submitTranscriptReviewActionAnalytics({
        ...backendTarget(),
        reviewActionId: actionId,
        original: state.original,
        current,
        babelDiff: state.lastTranscriptionDiff,
        inputBoxes,
        aiReview: state.lastAiReview,
        metadata: {
          source: 'review-helper-extension',
          capturedAt: new Date().toISOString(),
          trpcStatus: entry.status,
          trpcOk: entry.ok,
          trpcUrl: entry.url || '',
          trpcMethod: entry.method || '',
          trpcDurationMs: entry.durationMs,
          workflowMode: state.settings.workflowMode
        }
      });
    } catch (error) {
      console.warn(
        `[babel-review] failed to submit submitTranscriptReviewAction analytics: ${
          errorMessage(error)
        }`
      );
    }
  }

  function editSessionComments(edit: (comments: ReviewSessionComments) => void): void {
    const session = state.activeSession;
    if (!session) {
      return;
    }

    session.comments ??= { sessionComment: '', cardComments: {} };
    edit(session.comments);
    commentRevision += 1;
    scheduleCommentSave();
  }

  function scheduleCommentSave(): void {
    window.clearTimeout(commentSaveTimer);
    commentSaveTimer = window.setTimeout(() => {
      commentSaveTimer = 0;
      void saveSessionCommentsNow().catch(error => {
        dialog.setStatus(`Comments were not saved: ${errorMessage(error)}`, true);
      });
    }, 500);
  }

  async function saveSessionCommentsNow(): Promise<void> {
    window.clearTimeout(commentSaveTimer);
    commentSaveTimer = 0;

    const session = state.activeSession;
    if (!session || commentRevision === savedCommentRevision) {
      return;
    }

    const targetRevision = commentRevision;
    const sessionId = session.sessionId;
    const comments = cloneComments(session);
    const target = sessionTarget();

    commentSaveChain = commentSaveChain
      .catch(() => undefined)
      .then(async () => {
        const result = await saveReviewSessionComments({
          ...target,
          sessionId,
          sessionComment: comments.sessionComment,
          cardComments: comments.cardComments
        });

        if (!state.activeSession || state.activeSession.sessionId !== sessionId) {
          return;
        }

        savedCommentRevision = Math.max(savedCommentRevision, targetRevision);
        if (targetRevision === commentRevision) {
          updateActiveSession(result);
        } else {
          updateActiveSession({
            ...result,
            comments: cloneComments(state.activeSession)
          });
        }
      });

    await commentSaveChain;
  }

  function resetTemplateSearchState(): void {
    // Searches dropped here never answer, so their dialog state must not stay loading.
    for (const cardId of templateSearchRevisions.keys()) {
      clearTemplateSearchController(cardId);
    }
  }

  function clearTemplateSearchController(cardId: string): void {
    const timer = templateSearchTimers.get(cardId);
    if (timer) {
      window.clearTimeout(timer);
      templateSearchTimers.delete(cardId);
    }
    templateSearchRevisions.delete(cardId);
    dialog.clearTemplateSearchState(cardId);
  }

  function updateActiveSession(nextSession: ReviewSessionData | null): void {
    state.activeSession = nextSession;
    if (!nextSession) {
      resetTemplateSearchState();
    }
  }

  function assertSession(sessionId: string, route: string): void {
    if (state.activeSession?.sessionId !== sessionId || window.location.href !== route) {
      throw new Error('The review session changed. Refresh Magic Review before continuing.');
    }
  }

  function scheduleTemplateSearch(cardId: string, query: string): void {
    const sessionId = state.activeSession?.sessionId;
    const route = window.location.href;
    if (!sessionId) {
      return;
    }

    const trimmed = query.trim();
    const nextRevision = ++templateSearchSequence;
    templateSearchRevisions.set(cardId, nextRevision);

    const pendingTimer = templateSearchTimers.get(cardId);
    if (pendingTimer) {
      window.clearTimeout(pendingTimer);
    }

    dialog.setTemplateSearchState(cardId, {
      query: trimmed,
      loading: Boolean(trimmed),
      error: '',
      results: []
    });

    if (!trimmed) {
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        const result = await searchReviewTemplates({
          ...sessionTarget(),
          query: trimmed,
          limit: 6
        });

        if (state.activeSession?.sessionId !== sessionId || route !== window.location.href || templateSearchRevisions.get(cardId) !== nextRevision) {
          return;
        }

        dialog.setTemplateSearchState(cardId, {
          loading: false,
          error: '',
          results: (result.results || []) as TemplateSearchResult[]
        });
      } catch (error) {
        if (state.activeSession?.sessionId !== sessionId || route !== window.location.href || templateSearchRevisions.get(cardId) !== nextRevision) {
          return;
        }
        dialog.setTemplateSearchState(cardId, {
          loading: false,
          error: errorMessage(error),
          results: []
        });
      } finally {
        if (templateSearchTimers.get(cardId) === timer) templateSearchTimers.delete(cardId);
      }
    }, 280);

    templateSearchTimers.set(cardId, timer);
  }

  /** Saves pending comments (unless told not to), runs one session request and adopts its result if the session is unchanged. */
  async function updateSession(
    busyLabel: string,
    request: (sessionId: string) => Promise<ReviewSessionData>,
    saveCommentsFirst = true
  ): Promise<ReviewSessionData> {
    const sessionId = state.activeSession?.sessionId;
    const route = window.location.href;
    if (!sessionId) {
      throw new Error('Review isn\'t ready yet.');
    }

    if (saveCommentsFirst) {
      await saveSessionCommentsNow();
      assertSession(sessionId, route);
    }
    dialog.setBusy(true, busyLabel);
    const response = await request(sessionId);
    assertSession(sessionId, route);
    // Comment edits not yet saved belong to the user, not the (older) comments in the response.
    const session = commentRevision === savedCommentRevision
      ? response
      : { ...response, comments: cloneComments(state.activeSession) };
    updateActiveSession(session);
    return session;
  }

  async function setCardTemplateMatch(cardId: string, templateId: string | null): Promise<void> {
    const session = templateId === null
      ? await updateSession('Removing template…', sessionId =>
        clearReviewSessionCardTemplateMatch({ ...sessionTarget(), sessionId, cardId }))
      : await updateSession('Matching template…', sessionId =>
        updateReviewSessionCardTemplateMatch({ ...sessionTarget(), sessionId, cardId, templateId }));
    clearTemplateSearchController(cardId);
    dialog.renderSession(session, templateId === null ? 'Template removed.' : 'Template matched.');
  }

  function requireActionId(): string {
    const actionId = getLiveReviewActionId();
    if (!actionId) {
      throw new Error('Couldn\'t find this review. Reload the page.');
    }
    return actionId;
  }

  function requireBaseline(): { actionId: string; original: NormalizedReviewAction; current: NormalizedReviewAction } {
    const actionId = requireActionId();
    if (!state.original || !state.current) {
      throw new Error('Transcript not loaded yet. Try again.');
    }
    if (state.current.actionId !== actionId || state.current.actionLevel <= 1
      || state.original.actionId === actionId || state.original.actionLevel !== 1) {
      throw new Error('Both the original and current transcript are needed.');
    }
    return {
      actionId,
      original: state.original,
      current: state.current
    };
  }

  async function createInteractiveSession(run: ReviewRun): Promise<ReviewSessionData> {
    const target = backendTarget();
    const result = await createReviewSession({
      ...target,
      reviewActionId: run.snapshot.reviewActionId,
      original: run.snapshot.original,
      current: run.snapshot.current,
      babelDiff: state.lastTranscriptionDiff
    });

    assertRun(run);
    resetTemplateSearchState();
    updateActiveSession(result);
    sessionBackendBaseUrl = target.backendBaseUrl;
    commentRevision = 0;
    savedCommentRevision = 0;
    window.clearTimeout(commentSaveTimer);
    commentSaveTimer = 0;
    return result;
  }

  async function runFastMagicReview(run: ReviewRun): Promise<void> {
    const result = await generate({
      ...backendTarget(),
      reviewActionId: run.snapshot.reviewActionId,
      original: run.snapshot.original,
      current: run.snapshot.current,
      babelDiff: state.lastTranscriptionDiff
    });

    state.lastAiReview = result?.llm || null;
    const feedback = Array.isArray(result?.llm?.feedback) ? result.llm.feedback : [];
    if (!feedback.length) {
      throw new Error('No feedback came back. Try again.');
    }

    const snapshot = await prepareApplication(run);
    const applied = await form.applyFeedback(feedback);
    if (!applied.applied) {
      throw new Error('Couldn\'t find the feedback form.');
    }
    await applyPreparedGrades(run, snapshot);
    activeRun = null;

    form.setState('done', `Applied (${applied.applied})`);
    form.pushToast(`Applied feedback to ${applied.applied} categories.`, false);
    window.setTimeout(() => form.setState('idle', 'Magic Review'), 1600);
  }

  async function runInteractiveMagicReview(run: ReviewRun): Promise<void> {
    dialog.openLoading('Preparing review…');

    const result = await createInteractiveSession(run);
    dialog.renderSession(result, 'Open a change to see the suggestion.');
    if (run.error) throw run.error;
    form.setState('done', 'Review Open');
    form.pushToast('Review opened.', false);
    window.setTimeout(() => form.setState('idle', 'Magic Review'), 1200);
  }

  async function refreshInteractiveSession(): Promise<void> {
    const { actionId } = requireBaseline();
    cancelReviewRun();
    updateActiveSession(null);
    const revision = reviewRevision;
    const route = window.location.href;
    dialog.setBusy(true, 'Refreshing…');
    form.setGradingStatus('Preparing review…');

    try {
      await refetchReviewAction(actionId);
      await refreshStableOriginal(actionId);
      const run = beginReviewRun(actionId, revision, route);
      const session = await createInteractiveSession(run);
      dialog.renderSession(session, 'Up to date.');
      if (run.error) throw run.error;
    } catch (error) {
      if (revision === reviewRevision) {
        cancelReviewRun();
        form.setGradingStatus('Grading not ready — retry Magic Review', true);
      }
      throw error;
    }
  }

  async function generateSuggestionsForSession(): Promise<void> {
    const session = await updateSession('Generating ideas…', sessionId =>
      generateReviewSessionSuggestions({ ...sessionTarget(), sessionId }));
    dialog.renderSession(session, session.suggestions?.length ? 'Ideas ready.' : 'No ideas this time.');
  }

  async function decideSuggestion(proposalId: string, decision: 'approved' | 'rejected'): Promise<void> {
    const approved = decision === 'approved';
    const session = await updateSession(
      approved ? 'Approving…' : 'Rejecting…',
      sessionId => decideReviewSessionSuggestion({ ...sessionTarget(), sessionId, proposalId, decision }),
      false
    );
    dialog.renderSession(session, approved ? 'Suggestion approved.' : 'Suggestion rejected.');
  }

  async function finalizeInteractiveSession(mode: 'apply' | 'skip'): Promise<void> {
    const sessionId = state.activeSession?.sessionId;
    if (!sessionId) {
      throw new Error('Review isn\'t ready yet.');
    }

    const run = activeRun;
    if (!run) throw new Error('The review changed. Refresh Magic Review before applying.');
    assertRun(run);
    await saveSessionCommentsNow();
    assertRun(run);
    dialog.setBusy(true, 'Applying…');
    const result = await finalizeReviewSession({
      ...sessionTarget(),
      sessionId,
      mode
    });

    const feedback = Array.isArray(result.categoryFeedback) ? result.categoryFeedback : [];
    if (!feedback.length) {
      throw new Error('No feedback came back. Try again.');
    }

    const snapshot = await prepareApplication(run);
    const applied = await form.applyFeedback(feedback);
    state.lastAiReview = result.aiReview || { feedback };

    if (!applied.applied) {
      throw new Error('Couldn\'t find the feedback form.');
    }
    await applyPreparedGrades(run, snapshot);
    activeRun = null;

    updateActiveSession(null);
    dialog.close();
    form.setState('done', `Applied (${applied.applied})`);
    form.pushToast(`Applied feedback to ${applied.applied} categories.`, false);
    window.setTimeout(() => form.setState('idle', 'Magic Review'), 1600);
  }

  async function runMagicReview(): Promise<void> {
    if (state.generating) {
      return;
    }

    state.generating = true;
    cancelReviewRun();
    reviewRoute = window.location.href;
    const revision = reviewRevision;
    const route = reviewRoute;
    form.setState('loading', 'Finding task…');
    form.setGradingStatus('Preparing review…');

    try {
      if (!settingsReady) throw new Error('Could not read the review workflow. Reload the extension before starting a review.');
      resetReviewSnapshot();
      const actionId = await ensureCurrentReviewActionId();
      form.setState('loading', state.settings.workflowMode === 'interactive' ? 'Opening…' : 'Generating…');

      await refetchReviewAction(actionId);
      await refreshStableOriginal(actionId);
      if (usesLocalD1(state.settings.workflowMode)) {
        const pair=requireBaseline();
        if (revision!==reviewRevision || route!==window.location.href || pair.actionId!==actionId) throw new Error('Review changed before local inference.');
        localReview=new AbortController();
        form.setState('loading','Local D1 preview…');
        await __requestLocalD1({kind:'review',input:{reviewActionId:actionId,original:pair.original,current:pair.current,babelDiff:state.lastTranscriptionDiff}},localReview.signal);
        form.setGradingStatus('Local proposals are in the D1 workspace; nothing was applied.');
        form.setState('idle','Magic Review');return;
      }

      const run = beginReviewRun(actionId, revision, route);

      if (state.settings.workflowMode === 'interactive') {
        await runInteractiveMagicReview(run);
      } else {
        await runFastMagicReview(run);
      }
    } catch (error) {
      if (revision === reviewRevision) {
        cancelReviewRun();
        form.setGradingStatus('Grades not applied — retry Magic Review', true);
      }
      const message = errorMessage(error);
      if (dialog.isOpen()) {
        dialog.setStatus(`Magic Review failed: ${message}`, true);
      }
      form.setState('error', 'Retry');
      form.pushToast(`Magic Review failed: ${message}`, true);
    } finally {
      state.generating = false;
    }
  }

  /** Runs a dialog action and reports a failure in the dialog status and a toast. */
  async function runDialogAction(failureLabel: string, action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      const message = errorMessage(error);
      dialog.setStatus(message, true);
      form.pushToast(`${failureLabel}: ${message}`, true);
    }
  }

  function installDialog(): void {
    dialog.mount({
      onClose: () => {
        closeSession();
        form.setState('idle', 'Magic Review');
      },
      onRefresh: () => runDialogAction('Refresh failed', refreshInteractiveSession),
      onGenerateSuggestions: () => runDialogAction('Suggestion generation failed', generateSuggestionsForSession),
      onFinalize: (mode) => runDialogAction('Apply failed', async () => {
        try {
          await finalizeInteractiveSession(mode);
        } catch (error) {
          form.setGradingStatus('Grades not applied — refresh Magic Review', true);
          throw error;
        }
      }),
      onCardCommentChange: (cardId, value) => editSessionComments(comments => {
        if (value.trim()) {
          comments.cardComments[cardId] = value;
        } else {
          delete comments.cardComments[cardId];
        }
      }),
      onTemplateSearch: scheduleTemplateSearch,
      onTemplateSelect: (cardId, templateId) =>
        runDialogAction('Template match failed', () => setCardTemplateMatch(cardId, templateId)),
      onTemplateClear: (cardId) => runDialogAction('Template removal failed', () => setCardTemplateMatch(cardId, null)),
      onSessionCommentChange: (value) => editSessionComments(comments => {
        comments.sessionComment = value;
      }),
      onSuggestionDecision: (proposalId, decision) =>
        runDialogAction('Suggestion update failed', () => decideSuggestion(proposalId, decision))
    });
  }

  return {
    async start(): Promise<void> {
      bridge.inject();
      installDialog();
      window.addEventListener('popstate', checkRoute);
      window.addEventListener('hashchange', checkRoute);
      window.addEventListener('pagehide', () => cancelReviewRun());

      try {
        // Options saved while this tab is open apply to its next request; a save made during the load wins.
        let changed = false;
        onSettingsChanged(settings => {
          changed = true;
          settingsReady = true;
          if (usesLocalD1(settings.workflowMode) !== usesLocalD1(state.settings.workflowMode)) {
            cancelReviewRun();
            if (usesLocalD1(settings.workflowMode)) {
              window.clearTimeout(commentSaveTimer);
              form.setGradingStatus('Local D1 preview — open the D1 workspace from extension settings.');
            } else form.setGradingStatus('Hosted workflow selected.');
          }
          state.settings = settings;
        });
        const settings = await loadSettings();
        if (!changed) state.settings = settings;
        settingsReady = true;
      } catch {
        // Keep defaults when storage is unavailable; captures remain in memory.
      }
      if (settingsReady && !usesLocalD1(state.settings.workflowMode)) bridge.prefillReviewerRatings();
      void clearLegacyReviewSnapshots().catch(() => undefined);

      bridge.onReviewActionCaptured(handleCapturedEntry);
      bridge.onTranscriptionDiff((payload) => {
        const actionId = payload.currentReviewActionId || state.reviewActionId || getReviewActionIdFromUrl();
        if (!actionId) {
          return;
        }

        if (!payload.ok) {
          resolveDiffWaiters(actionId, null, new Error(payload.error || 'Couldn\'t load the transcript changes.'));
          return;
        }

        resolveDiffWaiters(actionId, payload);
      });

      form.ensure(() => runMagicReview());
      const revision = reviewRevision;
      if (usesLocalD1(state.settings.workflowMode)) {
        form.setGradingStatus('Local D1 preview — open the D1 workspace from extension settings.');
      } else if (grader) {
        void grader.available().then(available => {
          if (revision === reviewRevision && !activeRun) {
            form.setGradingStatus(available ? 'Grading ready' : 'Grading unavailable. Reload Review Grader.', !available);
          }
        }).catch(() => {
          if (revision === reviewRevision && !activeRun) form.setGradingStatus('Grading unavailable. Reload Review Grader.', true);
        });
      } else {
        form.setGradingStatus('Grading unavailable — comments only');
      }
    },
    async getGradingSnapshot(): Promise<GradingSnapshot> {
      checkRoute();
      const route = window.location.href;
      if (!getReviewActionIdFromUrl()) await captureCurrentReviewAction();
      const actionId = await ensureCurrentReviewActionId();
      await refetchReviewAction(actionId);
      await refreshStableOriginal(actionId);
      const pair = requireBaseline();
      if (route !== window.location.href || pair.actionId !== actionId) {
        throw new Error('The review changed while reading the transcript. Try again.');
      }
      return { reviewActionId: actionId, original: structuredClone(pair.original), current: structuredClone(pair.current) };
    },
    ensureMagicButton(): void {
      checkRoute();
      if (settingsReady && !usesLocalD1(state.settings.workflowMode)) bridge.prefillReviewerRatings();
      form.ensure(() => runMagicReview());
    }
  };
}
