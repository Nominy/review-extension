import { keyedRequest, readReviewKey, readReviewModel, REVIEW_KEY_STORAGE, REVIEW_MODEL_STORAGE, REVIEW_DECISION_MODELS, saveReviewKey, saveReviewModel } from '../core/review-key';
import { ensureReviewUiStyles } from './styles';

let modelPanelSequence = 0;

export function mountKeyPanel(host: HTMLElement, getBase: () => string | Promise<string>): void {
  ensureReviewUiStyles();
  const panel = document.createElement('section');
  panel.className = 'bui-root bui-card'; panel.dataset.buiAccent = 'orange';
  panel.style.cssText = 'padding:16px;display:grid;gap:10px;max-width:640px';
  panel.innerHTML = '<strong>OpenRouter</strong><p>Shared by Review Helper in Babel and Review Lab on this browser. Stored locally in the extension.</p><input class="bui-input" data-field="key" type="password" autocomplete="off" aria-label="OpenRouter API key" placeholder="sk-or-…"><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="bui-button" type="button" data-action="save">Save key</button><button class="bui-button" type="button" data-action="remove">Remove key</button><button class="bui-button" type="button" data-action="usage">Check usage</button></div><p role="status" style="white-space:pre-line;margin:0"></p><label style="display:grid;gap:6px"><span>Review decision model</span><input class="bui-input" data-field="model" type="text" autocomplete="off" spellcheck="false" aria-label="OpenRouter decision model" placeholder="Server default (cloudflare/clef-omni)"><datalist data-role="decision-model-suggestions"></datalist></label><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="bui-button" type="button" data-action="save-model">Save model</button><button class="bui-button" type="button" data-action="reset-model">Use server default</button></div><p data-role="model-status" style="margin:0">Enter any OpenRouter decision-model ID. Suggestions are optional. Template authoring uses the server writing model.</p>';
  host.append(panel);
  const input = panel.querySelector<HTMLInputElement>('input[data-field=key]')!;
  const modelInput = panel.querySelector<HTMLInputElement>('input[data-field=model]')!;
  const suggestions = panel.querySelector<HTMLDataListElement>('datalist')!;
  suggestions.id = `review-decision-models-${++modelPanelSequence}`;
  modelInput.setAttribute('list', suggestions.id);
  for (const model of REVIEW_DECISION_MODELS) {
    const option = document.createElement('option');
    option.value = model; option.textContent = model;
    suggestions.append(option);
  }
  const status = panel.querySelector('[role=status]') as HTMLElement;
  const modelStatus = panel.querySelector('[data-role=model-status]') as HTMLElement;
  let revision = 0;
  const refresh = async () => { const current = ++revision; const key = await readReviewKey(); if (current === revision) status.textContent = key ? `Saved key ending ${key.slice(-4)}. Ready in Babel and Lab.` : 'No key saved.'; };
  const refreshModel = async () => { const model = await readReviewModel(); modelInput.value = model; modelStatus.textContent = model ? `Using ${model} for review decisions.` : 'Using the backend decision model (default: cloudflare/clef-omni).'; };
  void refresh();
  void refreshModel();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (REVIEW_KEY_STORAGE in changes) void refresh();
    if (REVIEW_MODEL_STORAGE in changes) void refreshModel();
  });
  panel.addEventListener('click', async event => {
    const action = (event.target as HTMLElement).closest('button')?.dataset.action;
    if (!action) return;
    const buttons = panel.querySelectorAll('button'); buttons.forEach(button => button.disabled = true);
    try {
      if (action === 'save') { await saveReviewKey(input.value); input.value = ''; await refresh(); }
      if (action === 'remove') { await chrome.storage.local.remove(REVIEW_KEY_STORAGE); input.value = ''; await refresh(); }
      if (action === 'save-model' || action === 'reset-model') {
        try { await saveReviewModel(action === 'reset-model' ? '' : modelInput.value); await refreshModel(); }
        catch (error) { modelStatus.textContent = error instanceof Error ? error.message : String(error); }
      }
      if (action === 'usage') {
        const current = ++revision;
        status.textContent = 'Checking usage…';
        const data = await keyedRequest<Record<string, unknown>>(await getBase(), '/api/review/key-usage');
        const money = (value: unknown) => typeof value === 'number' ? `$${value.toFixed(4)}` : 'Unavailable';
        if (current === revision) status.textContent = `Key usage: ${money(data.usage)}\nToday: ${money(data.usage_daily)} · This month: ${money(data.usage_monthly)}\nRemaining key limit: ${data.limit_remaining === null ? 'No key limit' : money(data.limit_remaining)}\nThis is the key limit, not the account balance.`;
      }
    } catch (error) { status.textContent = error instanceof Error ? error.message : String(error); }
    finally { buttons.forEach(button => button.disabled = false); }
  });
}
