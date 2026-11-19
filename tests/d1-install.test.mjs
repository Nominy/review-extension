import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {fileURLToPath} from 'node:url';

// Exercise the actual installer from the source-independent Chrome Store payload.
test('contract C-D1-3: a resumed range starts at its saved offset and corrupt model data is never activated',async()=>{
  const digest='3cff70d801d7c2086ffa2979046051b2727f160acb2eaeb3a77512be41c6a29e';
  const bytes=new Uint8Array(625);let length=3;
  let receipt={bytes:length,hash:createHash('sha256').update(bytes.subarray(0,length)).digest('hex'),complete:false};
  const requests=[],messages=[];
  const dataFile={getFile:async()=>({size:length}),createSyncAccessHandle:async()=>({truncate:n=>length=n,read:(v,{at})=>{v.set(bytes.subarray(at,at+v.length));return v.length;},write:(v,{at})=>{bytes.set(v,at);length=at+v.length;return v.length;},flush(){},close(){}})};
  const receiptFile={getFile:async()=>new Blob([JSON.stringify(receipt)]),createWritable:async()=>({write:async text=>{receipt=JSON.parse(text);},close:async()=>{}})};
  const dir={getFileHandle:async name=>{assert([digest,digest+'.json'].includes(name));return name.endsWith('.json')?receiptFile:dataFile;}};
  const self={postMessage:m=>messages.push(m)};
  const fetch=async(url,init)=>{requests.push({url,range:init.headers.Range,credentials:init.credentials});const res=new Response(bytes.slice(3),{status:206,headers:{'content-range':'bytes 3-624/625'}});Object.defineProperty(res,'url',{value:url});return res;};
  const archive=fileURLToPath(new URL('../offline/store-d1.tgz',import.meta.url));
  const script=execFileSync('tar',['-xOf',archive,'dist/d1/model-install-worker.js'],{encoding:'utf8'});
  runInNewContext(script,{self,navigator:{storage:{getDirectory:async()=>({getDirectoryHandle:async()=>dir})},locks:{request:async(_n,_o,run)=>run()}},URL,Uint8Array,Uint32Array,DataView,ArrayBuffer,AbortController,AbortSignal,DOMException,performance,setTimeout,clearTimeout,fetch});
  await self.onmessage({data:'install'});
  assert.equal(requests.length,1);assert.equal(requests[0].range,'bytes=3-624');assert.equal(requests[0].credentials,'omit');
  assert.equal(messages.at(-1).type,'error');assert.match(messages.at(-1).message,/checksum mismatch/i);assert(!messages.some(m=>m.type==='ready'));
  assert.equal(length,0);assert.equal(receipt.bytes,0);assert.equal(receipt.complete,false);
});
