import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundled = await build({ entryPoints: ['src/core/lab-studio.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { connectStudio, disconnectStudio, ensureStudioScript, studioConnected } =
  await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));

/** Chrome's permissions and scripting APIs: `answer` is what the reviewer does with the prompt. */
function browser({ granted = false, answer = true, registered = [] } = {}) {
  const state = { granted, registered: [...registered], requests: [], scriptingReads: 0 };
  const scripting = {
    getRegisteredContentScripts: async ({ ids }) => state.registered.filter(script => ids.includes(script.id)),
    registerContentScripts: async scripts => { state.registered.push(...scripts); },
    unregisterContentScripts: async ({ ids }) => { state.registered = state.registered.filter(script => !ids.includes(script.id)); }
  };
  const api = {
    permissions: {
      contains: async () => state.granted,
      request: async access => { state.requests.push(access); state.granted ||= answer; return answer; },
      remove: async () => { state.granted = false; return true; }
    },
    // Chrome exposes chrome.scripting only while the optional permission is held.
    get scripting() { state.scriptingReads++; return state.granted ? scripting : undefined; }
  };
  return { api, state };
}

test('connecting asks Chrome for the studio site only and puts the Lab key script on Template Lab there', async () => {
  const { api, state } = browser();
  assert.equal(await studioConnected(api), false);
  assert.equal(await ensureStudioScript(api), false, 'nothing is registered before the reviewer connects');
  assert.equal(state.registered.length, 0);

  assert.equal(await connectStudio(api), true);
  assert.deepEqual(state.requests, [{ permissions: ['scripting'], origins: ['https://studio.reviewgen.ovh/*'] }]);
  assert.deepEqual(state.registered, [{
    id: 'lab-key-studio', matches: ['https://studio.reviewgen.ovh/templates-lab*'], js: ['dist/content/lab-key.js'], runAt: 'document_idle'
  }]);
  assert.equal(await studioConnected(api), true);
});

test('a refused prompt leaves nothing behind', async () => {
  const { api, state } = browser({ answer: false });
  assert.equal(await connectStudio(api), false);
  assert.equal(state.registered.length, 0);
  assert.equal(await studioConnected(api), false);
});

test('a connected studio gets its script back after Chrome dropped it, and never twice', async () => {
  const { api, state } = browser({ granted: true });
  assert.equal(await ensureStudioScript(api), true);
  assert.equal(await ensureStudioScript(api), true);
  assert.equal(state.registered.length, 1);
});

test('disconnecting removes the script and gives the site back', async () => {
  const { api, state } = browser({ granted: true });
  await ensureStudioScript(api);
  await disconnectStudio(api);
  assert.equal(state.registered.length, 0);
  assert.equal(await studioConnected(api), false);
  await disconnectStudio(api);
});
