import { STORAGE_KEY_SESSIONS, STORAGE_KEY_SELECTED, STORAGE_KEY_SETTINGS } from './constants';
import { sanitizeSettings } from './runtime-config';
import type { ExtensionSettings } from './types';

export async function loadSettings(): Promise<ExtensionSettings> {
  const data = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  return sanitizeSettings((data[STORAGE_KEY_SETTINGS] as Partial<ExtensionSettings>) || {});
}

export async function saveSettings(settings: Partial<ExtensionSettings>): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: sanitizeSettings(settings) });
}

/** Review snapshots are no longer persisted; drop copies left by older versions. */
export async function clearLegacyReviewSnapshots(): Promise<void> {
  await chrome.storage.local.remove([STORAGE_KEY_SESSIONS, STORAGE_KEY_SELECTED]);
}
