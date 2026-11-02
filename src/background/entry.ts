import { createHubMessageListener } from '../core/hub';
import { readReviewKey, readReviewModel } from '../core/review-key';
import { loadSettings, saveSettings } from '../core/storage';

chrome.runtime.onMessageExternal.addListener(createHubMessageListener({
  version: chrome.runtime.getManifest().version,
  loadSettings,
  saveSettings,
  readCredentials: async () => {
    const [key, model] = await Promise.all([readReviewKey(), readReviewModel()]);
    return { apiKeySaved: Boolean(key), customModel: Boolean(model) };
  },
  openOptions: () => chrome.runtime.openOptionsPage()
}));
