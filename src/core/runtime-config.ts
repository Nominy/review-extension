import {
  ALLOW_BACKEND_OVERRIDES,
  DEFAULT_BACKEND_BASE_URL,
  DEFAULT_BACKEND_BASE_URL_FALLBACKS,
  ENABLE_SUBMIT_ANALYTICS
} from './build-flavor';
import type { ExtensionSettings } from './types';
import { D1_CAN_OPT_IN } from './local-d1';

export const DEFAULT_SETTINGS: ExtensionSettings = {
  backendBaseUrl: DEFAULT_BACKEND_BASE_URL,
  backendBaseUrlFallbacks: [...DEFAULT_BACKEND_BASE_URL_FALLBACKS],
  refreshTimeoutMs: 9000,
  workflowMode: 'interactive'
};

export const RUNTIME_POLICY = {
  allowBackendOverrides: ALLOW_BACKEND_OVERRIDES,
  enableSubmitAnalytics: ENABLE_SUBMIT_ANALYTICS
} as const;

/** Trimmed URL when it is absolute http(s); anything else would resolve against the Babel page it runs on. */
export function serverUrl(value: unknown): string {
  const text = String(value || '').trim();
  try {
    const { protocol } = new URL(text);
    return protocol === 'https:' || protocol === 'http:' ? text : '';
  } catch {
    return '';
  }
}

export function sanitizeSettings(input?: Partial<ExtensionSettings> | null): ExtensionSettings {
  const next: ExtensionSettings = {
    backendBaseUrl: input?.backendBaseUrl ?? DEFAULT_SETTINGS.backendBaseUrl,
    backendBaseUrlFallbacks: input?.backendBaseUrlFallbacks ?? DEFAULT_SETTINGS.backendBaseUrlFallbacks,
    refreshTimeoutMs: input?.refreshTimeoutMs ?? DEFAULT_SETTINGS.refreshTimeoutMs,
    workflowMode: input?.workflowMode ?? DEFAULT_SETTINGS.workflowMode
  };

  if (!ALLOW_BACKEND_OVERRIDES) {
    next.backendBaseUrl = DEFAULT_SETTINGS.backendBaseUrl;
    next.backendBaseUrlFallbacks = [...DEFAULT_SETTINGS.backendBaseUrlFallbacks];
  } else {
    next.backendBaseUrl = serverUrl(next.backendBaseUrl) || DEFAULT_SETTINGS.backendBaseUrl;
    next.backendBaseUrlFallbacks = Array.isArray(next.backendBaseUrlFallbacks)
      ? next.backendBaseUrlFallbacks.map(serverUrl).filter(Boolean)
      : [...DEFAULT_SETTINGS.backendBaseUrlFallbacks];
  }

  // Browsers fire timers with a delay above 2^31 - 1 ms immediately, so longer timeouts are capped.
  next.refreshTimeoutMs =
    Number.isFinite(next.refreshTimeoutMs) && Number(next.refreshTimeoutMs) > 0
      ? Math.min(Number(next.refreshTimeoutMs), 2 ** 31 - 1)
      : DEFAULT_SETTINGS.refreshTimeoutMs;
  next.workflowMode = D1_CAN_OPT_IN && next.workflowMode === 'local' ? 'local' : next.workflowMode === 'fast' ? 'fast' : 'interactive';

  return next;
}
