import { HUB_MESSAGE_TYPE, HUB_PROTOCOL_VERSION, HUB_SENDER_IDS } from './constants';
import { DEFAULT_SETTINGS, RUNTIME_POLICY, serverUrl } from './runtime-config';
import type { ExtensionSettings } from './types';
import { D1_CAN_OPT_IN } from './local-d1';

/** Settings shape shared with Babel Workflow Helper's Community Center (and Gold Drafting). */
export interface SettingsSchema { extension: 'review-helper'; version: string; groups: SettingsGroup[] }
export interface SettingsGroup { id: string; title: string; description?: string; fields: SettingsField[] }
export type SettingsField = { key: string; label: string; help?: string; disabled?: boolean } & (
  | { type: 'boolean'; value: boolean }
  | { type: 'select'; value: string; options: Array<{ value: string; label: string }> }
  | { type: 'number'; value: number; min: number; max: number; step: number; unit?: string }
  | { type: 'text'; value: string; placeholder?: string; maxLength: number }
  | { type: 'status'; value: string }
);

export type HubOperation = 'ping' | 'settingsSchema' | 'settingsUpdate' | 'openOptions';
export interface HubRequest { type: typeof HUB_MESSAGE_TYPE; version: number; operation: string; key?: unknown; value?: unknown }
export type HubResponse =
  | { ok: true; version: string }
  | { ok: true; schema: SettingsSchema }
  | { ok: true }
  | { ok: false; error: string };

/** Whether an OpenRouter key and a custom review model are saved; their values never leave the extension. */
export interface CredentialState { apiKeySaved: boolean; customModel: boolean }

export interface HubDependencies {
  version: string;
  loadSettings(): Promise<ExtensionSettings>;
  saveSettings(settings: Partial<ExtensionSettings>): Promise<ExtensionSettings>;
  readCredentials(): Promise<CredentialState>;
  openOptions(): Promise<void>;
}

const OPERATIONS: readonly string[] = ['ping', 'settingsSchema', 'settingsUpdate', 'openOptions'];
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
const MIN_TIMEOUT_MS = 1000;
const URL_MAX_LENGTH = 2048;
const BACKUP_URLS_MAX_LENGTH = 4096;
const STATUS_KEYS = ['apiKey', 'model'];

export function isHubMessage(message: unknown): message is HubRequest {
  return typeof message === 'object' && message !== null && 'type' in message && message.type === HUB_MESSAGE_TYPE;
}

export function isHubSender(sender: { id?: string } | undefined): boolean {
  return typeof sender?.id === 'string' && HUB_SENDER_IDS.includes(sender.id);
}

export function buildSettingsSchema(
  settings: ExtensionSettings,
  credentials: CredentialState,
  version: string,
  allowServerOverrides: boolean = RUNTIME_POLICY.allowBackendOverrides
): SettingsSchema {
  const groups: SettingsGroup[] = [
    {
      id: 'review',
      title: 'Проверка',
      fields: [
        {
          key: 'workflowMode',
          label: 'Режим по умолчанию',
          help: 'В пошаговом режиме вы проверяете каждое исправление. В быстром отзыв заполняется сразу.' + (D1_CAN_OPT_IN?' Локальный D1 при выборе скачает модель (1,59 ГБ) один раз. Затем работает офлайн.':''),
          type: 'select',
          value: settings.workflowMode,
          options: [
            { value: 'interactive', label: 'Пошаговая проверка' },
            { value: 'fast', label: 'Быстрый' },
            ...(D1_CAN_OPT_IN ? [{ value:'local', label:'Локальный D1 — только предпросмотр' }] : [])
          ]
        },
        {
          key: 'refreshTimeoutMs',
          label: 'Время ожидания обновления',
          help: 'Сколько ждать, пока Babel перезагрузит проверку.',
          type: 'number',
          value: settings.refreshTimeoutMs,
          min: MIN_TIMEOUT_MS,
          max: MAX_TIMEOUT_MS,
          step: 500,
          unit: 'мс'
        }
      ]
    },
    {
      id: 'openrouter',
      title: 'OpenRouter',
      description: 'Ключ хранится только в этом браузере. Изменить ключ или модель можно в полных настройках.',
      fields: [
        { key: 'apiKey', label: 'Ключ API', type: 'status', value: credentials.apiKeySaved ? 'Ключ API сохранён' : 'Ключ API ещё не добавлен' },
        { key: 'model', label: 'Модель для проверки', type: 'status', value: credentials.customModel ? 'Выбранная вами модель' : 'Модель сервера по умолчанию' }
      ]
    }
  ];

  // Release builds use the official server only, so its address is not offered here either.
  if (allowServerOverrides) {
    groups.push({
      id: 'server',
      title: 'Сервер',
      fields: [
        {
          key: 'backendBaseUrl',
          label: 'Адрес сервера',
          help: 'Оставьте пустым, чтобы использовать официальный сервер.',
          type: 'text',
          value: settings.backendBaseUrl,
          placeholder: DEFAULT_SETTINGS.backendBaseUrl,
          maxLength: URL_MAX_LENGTH
        },
        {
          key: 'backendBaseUrlFallbacks',
          label: 'Резервные адреса серверов',
          help: 'Используются по порядку, если основной сервер недоступен. Разделяйте адреса запятыми.',
          type: 'text',
          value: settings.backendBaseUrlFallbacks.join(', '),
          maxLength: BACKUP_URLS_MAX_LENGTH
        }
      ]
    });
  }

  return { extension: 'review-helper', version, groups };
}

/** Validates one hub edit and returns the settings change to save, or a plain-language reason it was refused. */
export function settingsPatch(
  key: unknown,
  value: unknown,
  allowServerOverrides: boolean = RUNTIME_POLICY.allowBackendOverrides
): { ok: true; patch: Partial<ExtensionSettings> } | { ok: false; error: string } {
  if (key === 'workflowMode') {
    return value === 'interactive' || value === 'fast' || (D1_CAN_OPT_IN && value === 'local')
      ? { ok: true, patch: { workflowMode: value } }
      : { ok: false, error: 'Выберите пошаговую проверку или быстрый режим.' };
  }
  if (key === 'refreshTimeoutMs') {
    // Longer than the browser timer limit is capped by the normalizer, like on the options page.
    return typeof value === 'number' && Number.isFinite(value) && value >= MIN_TIMEOUT_MS
      ? { ok: true, patch: { refreshTimeoutMs: value } }
      : { ok: false, error: `Укажите время ожидания не меньше ${MIN_TIMEOUT_MS} мс.` };
  }
  if (allowServerOverrides && key === 'backendBaseUrl') {
    if (typeof value !== 'string' || value.length > URL_MAX_LENGTH) return { ok: false, error: 'Укажите более короткий адрес сервера.' };
    if (!value.trim()) return { ok: true, patch: { backendBaseUrl: DEFAULT_SETTINGS.backendBaseUrl } };
    return serverUrl(value)
      ? { ok: true, patch: { backendBaseUrl: value.trim() } }
      : { ok: false, error: 'Укажите полный адрес, начиная с https:// или http://.' };
  }
  if (allowServerOverrides && key === 'backendBaseUrlFallbacks') {
    if (typeof value !== 'string' || value.length > BACKUP_URLS_MAX_LENGTH) return { ok: false, error: 'Укажите меньше резервных адресов.' };
    const urls = value.split(/[\s,]+/).filter(Boolean);
    return urls.every((url) => serverUrl(url))
      ? { ok: true, patch: { backendBaseUrlFallbacks: urls } }
      : { ok: false, error: 'Каждый резервный адрес должен начинаться с https:// или http://.' };
  }
  if (typeof key === 'string' && STATUS_KEYS.includes(key)) {
    return { ok: false, error: 'Это можно изменить в полных настройках Review Helper.' };
  }
  return { ok: false, error: 'В Review Helper нет такой настройки. Установите обновление обоих расширений.' };
}

async function currentSchema(deps: HubDependencies, settings?: ExtensionSettings): Promise<SettingsSchema> {
  const [current, credentials] = await Promise.all([settings ?? deps.loadSettings(), deps.readCredentials()]);
  return buildSettingsSchema(current, credentials, deps.version);
}

export async function handleHubRequest(request: HubRequest, deps: HubDependencies): Promise<HubResponse> {
  if (request.version !== HUB_PROTOCOL_VERSION || typeof request.operation !== 'string' || !OPERATIONS.includes(request.operation)) {
    return { ok: false, error: 'Review Helper не понял этот запрос. Установите обновление обоих расширений.' };
  }
  const operation = request.operation as HubOperation;
  if (operation === 'ping') return { ok: true, version: deps.version };
  if (operation === 'openOptions') {
    await deps.openOptions();
    return { ok: true };
  }
  if (operation === 'settingsSchema') return { ok: true, schema: await currentSchema(deps) };

  const update = settingsPatch(request.key, request.value);
  if (!update.ok) return update;
  // saveSettings runs the same normalizer as the options page and returns what was stored.
  const saved = await deps.saveSettings({ ...(await deps.loadSettings()), ...update.patch });
  return { ok: true, schema: await currentSchema(deps, saved) };
}

/** `chrome.runtime.onMessageExternal` listener: answers only Babel Workflow Helper's hub messages. */
export function createHubMessageListener(deps: HubDependencies) {
  return (message: unknown, sender: { id?: string } | undefined, sendResponse: (response: HubResponse) => void): boolean => {
    if (!isHubSender(sender) || !isHubMessage(message)) return false;
    void handleHubRequest(message, deps)
      .catch((): HubResponse => ({ ok: false, error: 'Review Helper не смог это сделать. Попробуйте ещё раз.' }))
      .then(sendResponse);
    return true;
  };
}
