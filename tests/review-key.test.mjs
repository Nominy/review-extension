import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundled = await build({ entryPoints: ['src/core/review-key.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { keyedRequest, saveReviewKey, saveReviewModel, readReviewModel, REVIEW_KEY_STORAGE, REVIEW_MODEL_STORAGE } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));

test('contract C-KEY-1: paid calls read the latest separate key and reject missing keys and untrusted origins', async () => {
  const oldChrome = globalThis.chrome, oldFetch = globalThis.fetch;
  const store = {}, requests = [];
  globalThis.chrome = { storage: { local: { get: async () => store, set: async values => Object.assign(store, values) } } };
  globalThis.fetch = async (url, init) => { requests.push({ url, key: init.headers['X-OpenRouter-Key'], body: init.body }); return Response.json({ ok: true }); };
  try {
    await assert.rejects(keyedRequest('https://reviewgen.ovh', '/api/review/generate', {}));
    assert.equal(requests.length, 0, 'missing credentials must prevent a backend request');
    await saveReviewKey('sk-or-first');
    await keyedRequest('https://reviewgen.ovh', '/api/review/generate', { reviewActionId: 'fixture' });
    await saveReviewKey('sk-or-second');
    await keyedRequest('http://127.0.0.1:3001', '/api/templates-lab/replay', {});
    await keyedRequest('https://studio.reviewgen.ovh', '/api/templates-lab/replay', {});
    await assert.rejects(keyedRequest('https://evil.reviewgen.ovh', '/api/templates-lab/replay', {}), /only be sent/);
    await assert.rejects(keyedRequest('https://example.com', '/api/review/generate', {}), /only be sent/);
    await assert.rejects(keyedRequest('https://reviewgen.ovh', '//example.com', {}), /Unsupported/);
    delete store[REVIEW_KEY_STORAGE];
    await assert.rejects(keyedRequest('https://reviewgen.ovh', '/api/review/generate', {}));
    assert.deepEqual(requests.map(item => item.key), ['sk-or-first', 'sk-or-second', 'sk-or-second']);
    assert.ok(requests.every(item => !item.body.includes('sk-or-')));
  } finally { globalThis.chrome = oldChrome; globalThis.fetch = oldFetch; }
});

test('contract C-KEY-2: free-form model choice is preserved without restricting it to suggestions', async () => {
  const oldChrome = globalThis.chrome, oldFetch = globalThis.fetch;
  const store = { [REVIEW_KEY_STORAGE]: 'sk-or-key' }, models = [];
  globalThis.chrome = { storage: { local: { get: async () => store, set: async values => Object.assign(store, values), remove: async name => { delete store[name]; } } } };
  globalThis.fetch = async (_url, init) => { models.push(init.headers['X-OpenRouter-Model']); return Response.json({ ok: true }); };
  try {
    await keyedRequest('https://reviewgen.ovh', '/api/review/generate', {});
    store[REVIEW_MODEL_STORAGE] = 'custom/decision-model';
    assert.equal(await readReviewModel(), 'custom/decision-model');
    await saveReviewModel(' custom/decision-model ');
    await keyedRequest('https://reviewgen.ovh', '/api/review/grade', {});
    await assert.rejects(saveReviewModel('not a model'));
    await keyedRequest('https://reviewgen.ovh', '/api/review/generate', {});
    await saveReviewModel('');
    await keyedRequest('https://reviewgen.ovh', '/api/review/generate', {});
    assert.deepEqual(models, [undefined, 'custom/decision-model', 'custom/decision-model', undefined]);
  } finally { globalThis.chrome = oldChrome; globalThis.fetch = oldFetch; }
});

test('contract C-D1-1: offline review, grading and Lab requests cannot use a saved hosted key', async () => {
  const built=await build({entryPoints:['src/core/review-key.ts'],bundle:true,write:false,format:'esm',platform:'node',define:{__BABEL_LOCAL_D1__:'true'}});
  const local=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
  const oldFetch=globalThis.fetch,oldChrome=globalThis.chrome;let requests=0;
  globalThis.chrome={storage:{local:{get:async()=>({[REVIEW_KEY_STORAGE]:'sk-or-unused'})}}};
  globalThis.fetch=async()=>{requests++;throw Error('Unexpected hosted request');};
  try {
    for(const route of ['/api/review/generate','/api/review/grade','/api/templates-lab/replay']){
      await assert.rejects(local.keyedRequest('https://reviewgen.ovh',route,{evidence:'fixture'}),/disabled in the local D1 build/);
    }
    assert.equal(requests,0);
  } finally {globalThis.fetch=oldFetch;globalThis.chrome=oldChrome;}
});

test('contract C-D1-2: opting in blocks hosted decisions with a saved key; opting out restores hosted review',async()=>{
  const b=await build({entryPoints:['src/core/review-key.ts'],bundle:true,write:false,format:'esm',platform:'node',define:{__BABEL_STORE_D1__:'true'}});
  const {keyedRequest: request}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
  const oldChrome=globalThis.chrome,oldFetch=globalThis.fetch,settings={},calls=[];
  globalThis.chrome={storage:{local:{get:async()=>({'babel.review.settings.v1':settings,[REVIEW_KEY_STORAGE]:'sk-or-test'})}}};
  globalThis.fetch=async url=>{calls.push(url);return Response.json({ok:true});};
  try{
    const base='https://reviewgen.ovh';
    await request(base,'/api/review/generate',{});
    settings.workflowMode='local';
    for(const route of ['/api/review/generate','/api/review/grade','/api/review/sessions','/api/templates-lab/replay'])
      await assert.rejects(request(base,route,{}),/No hosted request was sent/);
    settings.workflowMode='interactive';await request(base,'/api/review/grade',{});
    assert.deepEqual(calls,[base+'/api/review/generate',base+'/api/review/grade']);
  }finally{globalThis.chrome=oldChrome;globalThis.fetch=oldFetch;}
});
