import { listenD1 } from '../../../shared/babel-inference/packages/babel-lfm3/src/d1-channel.mjs';
import { mountD1Workspace } from '../../../shared/babel-inference/packages/babel-lfm3/src/d1-workspace';
import { createD1Installer } from '../../../shared/babel-inference/packages/babel-lfm3/src/d1-installer';
import { localReviewInputs } from '../../review-backend/src/apps/review/local-decisions';
import type { GradingSnapshot, BabelDiffPayload } from '../src/core/types';
import { STORAGE_KEY_SETTINGS } from '../src/core/constants';
import { DEFAULT_THRESHOLD, THRESHOLD_KEY, validThreshold } from '../src/alpha-eval/confidence.js';
import { isAlphaWorkPage, decisionTask, decodePCM, validateSnapshot } from '../src/alpha-eval/core.js';
import { LIBRARY_SUMMARY } from '../src/alpha-eval/library-rules.js';
import { createSerialRunner } from '../src/alpha-eval/serial-runner.js';

const text = createD1Installer();
const audio = createD1Installer('audio');
const offlineOnly = chrome.runtime.getManifest().options_page === 'dist/d1/index.html';
const enableAlpha = document.querySelector<HTMLInputElement>('#enable-alpha')!;
const threshold = document.querySelector<HTMLInputElement>('#confidence-threshold')!;
const replay = document.querySelector<HTMLElement>('#replay')!;
const status = document.querySelector<HTMLElement>('#status')!;
const alphaKey = 'babel.review.alpha.audio';
let reviewEnabled = false;

function readThreshold() {
  const saved = localStorage.getItem(THRESHOLD_KEY);
  return saved?.trim() && validThreshold(Number(saved)) ? Number(saved) : DEFAULT_THRESHOLD;
}
threshold.value = String(readThreshold());
threshold.onchange = () => {
  if (validThreshold(threshold.valueAsNumber)) localStorage.setItem(THRESHOLD_KEY, threshold.value);
  threshold.value = String(readThreshold());
};
document.querySelector('#rules')!.textContent =
  `Library: ${LIBRARY_SUMMARY.sources} documents, ${LIBRARY_SUMMARY.examples} examples · ${LIBRARY_SUMMARY.revision}.`;

function syncInstallers() {
  text.setEnabled(reviewEnabled || enableAlpha.checked);
  audio.setEnabled(enableAlpha.checked);
  replay.hidden = !reviewEnabled;
}

const run = createSerialRunner(
  mountD1Workspace(chrome.runtime.getURL('dist/vendor/ort-lfm3/'), {
    async files(signal, withAudio) {
      const model = await text.files(signal);
      if (!withAudio) return model;
      return new Map([...model, ...(await audio.files(signal))]);
    },
    inUse(value) {
      text.inUse(value);
      audio.inUse(value);
    }
  })
);

type Input = GradingSnapshot & { babelDiff?: BabelDiffPayload | null };
async function preview(value: unknown, signal?: AbortSignal, gradeOnly = false) {
  if (!reviewEnabled) throw Error('Select Local D1 preview in Review Helper settings first.');
  const input = value as Input;
  if (
    !input?.reviewActionId ||
    input.reviewActionId !== input.current?.actionId ||
    input.original?.actionLevel !== 1 ||
    input.current.actionLevel <= 1 ||
    input.original.actionId === input.current.actionId ||
    !Array.isArray(input.original.annotations) ||
    !Array.isArray(input.current.annotations)
  )
    throw Error('Expected a distinct L1 reference and a current L2 review snapshot.');
  const prepared = localReviewInputs(input);
  const title = `Review ${input.reviewActionId} · ${prepared.revision} · bundled template catalog`;
  const questions = gradeOnly ? prepared.grades : [...prepared.questions, ...prepared.grades];
  return run(
    {
      title,
      questions,
      approval: false,
      findings: gradeOnly ? [] : prepared.deterministic,
      state: prepared.state
    },
    signal
  );
}

listenD1(
  (sender) => !!sender.tab && sender.url?.startsWith('https://dashboard.babel.audio/') === true,
  async (message, signal, sender) => {
    const m = message as { kind: string; input: Input; snapshot: unknown; audio: unknown };
    if (m?.kind === 'review' || m?.kind === 'grade') return preview(m.input, signal, m.kind === 'grade');
    if (sender.tab?.id === undefined || (m?.kind !== 'alpha-check' && m?.kind !== 'alpha-eval'))
      throw Error('Unsupported local operation.');
    // Chrome can retain the original document URL on the port after a Babel SPA transition.
    const tab = await chrome.tabs.get(sender.tab.id);
    signal.throwIfAborted();
    if (!tab.url || !isAlphaWorkPage(tab.url)) throw Error('Open an Alpha Eval work page first.');
    if (!text.ready || !audio.ready)
      throw Error('В настройках Alpha Eval включи Enable local audio и дождись готовности обеих загрузок.');
    if (m.kind === 'alpha-check') return { ok: true };
    validateSnapshot(m.snapshot);
    const reply = await run(decisionTask(m.snapshot, decodePCM(m.audio)), signal);
    if (!audio.ready) throw Error('Alpha Eval audio was disabled.');
    return { ...reply, threshold: readThreshold() };
  },
  () => {
    // Only the workspace holding the D1 lock can start an install or accept tasks.
    enableAlpha.checked = localStorage.getItem(alphaKey) === '1';
    enableAlpha.onchange = () => {
      localStorage.setItem(alphaKey, enableAlpha.checked ? '1' : '0');
      syncInstallers();
    };
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !(STORAGE_KEY_SETTINGS in changes)) return;
      reviewEnabled = offlineOnly || changes[STORAGE_KEY_SETTINGS].newValue?.workflowMode === 'local';
      syncInstallers();
    });
    void chrome.storage.local.get(STORAGE_KEY_SETTINGS).then((saved) => {
      reviewEnabled = offlineOnly || saved[STORAGE_KEY_SETTINGS]?.workflowMode === 'local';
      syncInstallers();
      enableAlpha.disabled = false;
      chrome.runtime.onMessage.addListener((message, sender, respond) => {
        if (sender.id === chrome.runtime.id && message === 'babel:d1:ping') respond(true);
      });
    });
  }
).catch((error) => {
  enableAlpha.disabled = true;
  status.textContent = String(error);
});

const file = document.querySelector<HTMLInputElement>('#snapshot')!;
file.onchange = async () => {
  try {
    const f = file.files?.[0];
    if (!f || f.size > 16 * 1024 * 1024) throw Error('Expected a review snapshot up to 16 MiB.');
    await preview(JSON.parse(await f.text()));
  } catch (error) {
    status.textContent = String(error);
  } finally {
    file.value = '';
  }
};
