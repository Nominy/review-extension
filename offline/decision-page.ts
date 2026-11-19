import {listenD1} from '../../../shared/babel-inference/packages/babel-lfm3/src/d1-channel.mjs';
import {mountD1Workspace} from '../../../shared/babel-inference/packages/babel-lfm3/src/d1-workspace';
import {localReviewInputs} from '../../review-backend/src/apps/review/local-decisions';
import type {GradingSnapshot,BabelDiffPayload} from '../src/core/types';
import {createD1Installer} from '../../../shared/babel-inference/packages/babel-lfm3/src/d1-installer';
import {STORAGE_KEY_SETTINGS} from '../src/core/constants';
const installer=createD1Installer();
const offlineOnly=chrome.runtime.getManifest().options_page==='dist/d1/index.html';
const syncMode=async()=>installer.setEnabled(offlineOnly||(await chrome.storage.local.get(STORAGE_KEY_SETTINGS))[STORAGE_KEY_SETTINGS]?.workflowMode==='local');
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&STORAGE_KEY_SETTINGS in changes)void syncMode();});
void syncMode();
const run=mountD1Workspace(chrome.runtime.getURL('dist/vendor/ort-lfm3/'),installer);
type Input=GradingSnapshot&{babelDiff?:BabelDiffPayload|null};
async function preview(value:unknown,signal?:AbortSignal,gradeOnly=false){
  const input=value as Input;
  if(!input?.reviewActionId||input.reviewActionId!==input.current?.actionId||input.original?.actionLevel!==1||input.current.actionLevel<=1||input.original.actionId===input.current.actionId||!Array.isArray(input.original.annotations)||!Array.isArray(input.current.annotations))throw Error('Expected a distinct L1 reference and a current L2 review snapshot.');
  const prepared=localReviewInputs(input),title=`Review ${input.reviewActionId} · ${prepared.revision} · bundled template catalog`;
  const questions=gradeOnly?prepared.grades:[...prepared.questions,...prepared.grades];
  return run({title,questions,approval:false,findings:gradeOnly?[]:prepared.deterministic,state:prepared.state},signal);
}
listenD1(sender=>!!sender.tab && sender.url?.startsWith('https://dashboard.babel.audio/')===true,async(message,signal)=>{
  const m=message as {kind:string;input:Input};if(!['review','grade'].includes(m?.kind))throw Error('Unsupported review operation.');return preview(m.input,signal,m.kind==='grade');
},()=>{chrome.runtime.onMessage.addListener((message,sender,respond)=>{if(sender.id===chrome.runtime.id&&message==='babel:d1:ping')respond(true);});}).catch(e=>{document.querySelector('#status')!.textContent=String(e);});
const file=document.querySelector<HTMLInputElement>('#snapshot')!;document.querySelector<HTMLElement>('#replay')!.hidden=false;
file.onchange=async()=>{try{const f=file.files?.[0];if(!f||f.size>16*1024*1024)throw Error('Expected a review snapshot up to 16 MiB.');await preview(JSON.parse(await f.text()));}catch(e){document.querySelector('#status')!.textContent=String(e);}finally{file.value='';}};
