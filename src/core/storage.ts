import { STORAGE_KEY_SESSIONS, STORAGE_KEY_SELECTED, STORAGE_KEY_SETTINGS } from './constants';
import { sanitizeSettings } from './runtime-config';
import type { ExtensionSettings } from './types';

export async function loadSettings(): Promise<ExtensionSettings> {
  const data = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  return sanitizeSettings((data[STORAGE_KEY_SETTINGS] as Partial<ExtensionSettings>) || {});
}

/** Stores the sanitized settings and returns them, since they can differ from what was typed. */
export async function saveSettings(settings: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const sanitized = sanitizeSettings(settings);
  await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: sanitized });
  return sanitized;
}

/** Calls `listener` with the sanitized settings whenever they are saved, e.g. from the options page. */
export function onSettingsChanged(listener: (settings: ExtensionSettings) => void): void {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && STORAGE_KEY_SETTINGS in changes) {
      listener(sanitizeSettings((changes[STORAGE_KEY_SETTINGS].newValue as Partial<ExtensionSettings>) || {}));
    }
  });
}

/** Review snapshots are no longer persisted; drop copies left by older versions. */
export async function clearLegacyReviewSnapshots(): Promise<void> {
  await chrome.storage.local.remove([STORAGE_KEY_SESSIONS, STORAGE_KEY_SELECTED]);
}
