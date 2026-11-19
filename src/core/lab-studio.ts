/**
 * Template Lab's production address. Review Helper is not installed for it: the reviewer connects
 * it in settings, which asks Chrome for this one site and registers the Lab key script there.
 * Other reviewers never see a permission prompt.
 */
export const STUDIO_ORIGIN = 'https://studio.reviewgen.ovh';
const ACCESS = { permissions: ['scripting'], origins: [`${STUDIO_ORIGIN}/*`] };
const SCRIPT_ID = 'lab-key-studio';

type StudioChrome = {
  permissions: {
    contains(access: typeof ACCESS): Promise<boolean>;
    request(access: typeof ACCESS): Promise<boolean>;
    remove(access: typeof ACCESS): Promise<boolean>;
  };
  /** Present only once the optional `scripting` permission is granted. */
  scripting?: {
    getRegisteredContentScripts(filter: { ids: string[] }): Promise<{ id: string }[]>;
    registerContentScripts(scripts: { id: string; matches: string[]; js: string[]; runAt: 'document_idle' }[]): Promise<void>;
    unregisterContentScripts(filter: { ids: string[] }): Promise<void>;
  };
};

const extension = (): StudioChrome => chrome as unknown as StudioChrome;

/** Whether the reviewer has connected the studio address. */
export function studioConnected(api: StudioChrome = extension()): Promise<boolean> {
  return api.permissions.contains(ACCESS);
}

/**
 * Registers the Lab key script on the studio address when it is connected and not registered.
 * Chrome drops registered scripts on some updates, so the background calls this at every start.
 */
export async function ensureStudioScript(api: StudioChrome = extension()): Promise<boolean> {
  if (!(await api.permissions.contains(ACCESS))) return false;
  const scripting = api.scripting;
  if (!scripting) throw new Error('Chrome granted the studio address but not the scripting API. Reload the extension.');
  const registered = await scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (!registered.length) {
    await scripting.registerContentScripts([{
      id: SCRIPT_ID, matches: [`${STUDIO_ORIGIN}/templates-lab*`], js: ['dist/content/lab-key.js'], runAt: 'document_idle'
    }]);
  }
  return true;
}

/** Asks Chrome for the studio address and registers the script. Must run inside a click handler. */
export async function connectStudio(api: StudioChrome = extension()): Promise<boolean> {
  if (!(await api.permissions.request(ACCESS))) return false;
  return ensureStudioScript(api);
}

/** Removes the script and gives the studio address back. */
export async function disconnectStudio(api: StudioChrome = extension()): Promise<void> {
  if (!(await api.permissions.contains(ACCESS))) return;
  await api.scripting?.unregisterContentScripts({ ids: [SCRIPT_ID] });
  await api.permissions.remove(ACCESS);
}
