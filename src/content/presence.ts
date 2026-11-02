import { EXTENSION_ID_ATTR, EXTENSION_VERSION_ATTR } from '../core/constants';

/** Marks `<html>` with this extension's ID and version so Babel Workflow Helper can list and message it. */
export function publishPresence(
  root: Element = document.documentElement,
  runtime: Pick<typeof chrome.runtime, 'id' | 'getManifest'> | undefined = globalThis.chrome?.runtime
): void {
  if (!runtime?.id) return;
  root.setAttribute(EXTENSION_ID_ATTR, runtime.id);
  root.setAttribute(EXTENSION_VERSION_ATTR, runtime.getManifest().version);
}
