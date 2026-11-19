import { STORAGE_KEY_SETTINGS } from './constants';
declare const __BABEL_STORE_D1__: boolean;
export const D1_CAN_OPT_IN = typeof __BABEL_STORE_D1__ !== 'undefined' && __BABEL_STORE_D1__;
declare const __BABEL_LOCAL_D1__: boolean;
export const D1_LOCAL_BUILD = typeof __BABEL_LOCAL_D1__ !== 'undefined' && __BABEL_LOCAL_D1__;
export function usesLocalD1(mode: unknown): boolean {
  return D1_LOCAL_BUILD || (D1_CAN_OPT_IN && mode === 'local');
}
export function assertHostedMode(mode: unknown): void {
  if (D1_LOCAL_BUILD) throw new Error('Hosted review requests are disabled in the local D1 build.');
  if (usesLocalD1(mode)) throw new Error('Local D1 preview is selected. No hosted request was sent.');
}
/** Check session operations at network admission, even if a content tab has stale settings. */
export async function requireHostedMode(): Promise<void> {
  const saved = D1_CAN_OPT_IN ? (await chrome.storage.local.get(STORAGE_KEY_SETTINGS))[STORAGE_KEY_SETTINGS] : undefined;
  assertHostedMode(saved?.workflowMode);
}
declare global {
  function __requestLocalD1(input:unknown,signal:AbortSignal):Promise<{ok:boolean;error?:string}>;
}
