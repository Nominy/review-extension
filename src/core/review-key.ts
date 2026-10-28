export const REVIEW_KEY_STORAGE = 'babel-review-openrouter-key-v1';

export async function readReviewKey(): Promise<string> {
  const data = await chrome.storage.local.get(REVIEW_KEY_STORAGE);
  return typeof data[REVIEW_KEY_STORAGE] === 'string' ? data[REVIEW_KEY_STORAGE] : '';
}

export async function saveReviewKey(value: string): Promise<void> {
  const key = value.trim();
  if (!key.startsWith('sk-or-') || key.length > 512 || /\s/.test(key)) throw new Error('Enter a valid OpenRouter key (sk-or-…).');
  await chrome.storage.local.set({ [REVIEW_KEY_STORAGE]: key });
}

export const REVIEW_MODEL_STORAGE = 'babel-review-openrouter-model-v1';
export const REVIEW_DECISION_MODELS = ['cloudflare/clef-omni', 'typesafe/jev-1.14'] as const;
const MODEL_ID = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i;

/** Empty means the backend decision default; an explicit model is sent unchanged. */
export async function readReviewModel(): Promise<string> {
  const data = await chrome.storage.local.get(REVIEW_MODEL_STORAGE);
  const model = data[REVIEW_MODEL_STORAGE];
  return typeof model === 'string' ? model : '';
}

export async function saveReviewModel(value: string): Promise<void> {
  const model = value.trim();
  if (!model) { await chrome.storage.local.remove(REVIEW_MODEL_STORAGE); return; }
  if (model.length > 128 || !MODEL_ID.test(model)) throw new Error('Enter an OpenRouter decision model ID, such as cloudflare/clef-omni.');
  await chrome.storage.local.set({ [REVIEW_MODEL_STORAGE]: model });
}

export function trustedReviewBase(base: string): string {
  const url = new URL(base);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Use the backend origin without a path.');
  if (!(url.origin === 'https://reviewgen.ovh' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) throw new Error('OpenRouter keys can only be sent to Reviewgen or a local review backend.');
  return url.origin;
}

export async function keyedRequest<T>(base: string, path: string, payload?: unknown, signal?: AbortSignal): Promise<T> {
  const origin = trustedReviewBase(base);
  if (!(path === '/api/review/key-usage' || path === '/api/review/generate' || path === '/api/review/sessions' || path === '/api/review/grade' || path === '/api/templates-lab/replay' || /^\/api\/review\/sessions\/[a-zA-Z0-9-]+\/template-suggestions$/.test(path))) throw new Error('Unsupported keyed request.');
  const key = await readReviewKey();
  if (!key) throw new Error('OpenRouter API key is not configured. Open Review Helper settings, enter your API key, and click Save key.');
  const model = await readReviewModel();
  const response = await fetch(origin + path, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-OpenRouter-Key': key, ...(model ? { 'X-OpenRouter-Model': model } : {}) },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    credentials: 'same-origin', redirect: 'error', signal: signal || AbortSignal.timeout(180000)
  });
  if (response.status === 404 && path === '/api/review/grade') throw new Error('This backend does not support Review Grader yet. Update the review backend to include /api/review/grade.');
  if (response.status === 404) throw new Error('This review backend needs an update. The requested endpoint is not deployed.');
  let data;
  try { data = await response.json(); }
  catch { throw new Error(`Review backend returned an invalid response (HTTP ${response.status}). Check the backend address and deployment.`); }
  if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error.split(key).join('[key]') : `Review request failed (${response.status}).`);
  return data as T;
}
