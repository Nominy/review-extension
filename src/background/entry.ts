import {STORAGE_KEY_SETTINGS} from '../core/constants';
import {D1_CAN_OPT_IN,D1_LOCAL_BUILD,usesLocalD1} from '../core/local-d1';
import { createHubMessageListener } from '../core/hub';
import { readReviewKey, readReviewModel } from '../core/review-key';
import { ensureStudioScript } from '../core/lab-studio';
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

function registerWorkspace(){
const workspaceUrl=chrome.runtime.getURL('dist/d1/index.html');
let opening:Promise<void>|undefined;
async function openWorkspace(alpha = false):Promise<void>{
  // Opening Alpha settings does not enable downloads or switch the review workflow.
  if(!alpha && !usesLocalD1((await loadSettings()).workflowMode))throw Error('Local D1 is not enabled.');
  return opening??=(async()=>{
    const [tab]=await chrome.runtime.getContexts({contextTypes:[chrome.runtime.ContextType.TAB],documentUrls:[workspaceUrl]});
    if(tab){await chrome.tabs.update(tab.tabId,{active:true});await chrome.windows.update(tab.windowId,{focused:true});}
    else await chrome.tabs.create({url:workspaceUrl});
    const until=Date.now()+12000;
    do{if(await chrome.runtime.sendMessage('babel:d1:ping').catch(()=>false))return;
      await new Promise(resolve=>setTimeout(resolve,100));
    }while(Date.now()<until);
    throw Error('Local D1 workspace did not open. Retry from settings.');
  })().finally(()=>{opening=undefined;});
}
chrome.storage.onChanged.addListener((changes,area)=>{
  const change=changes[STORAGE_KEY_SETTINGS];
  if(area==='local'&&change&&!usesLocalD1(change.oldValue?.workflowMode)&&usesLocalD1(change.newValue?.workflowMode))void openWorkspace().catch(console.error);
});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  const alpha = message === 'babel:d1:alpha';
  if((!alpha && message!=='babel:d1:open') || sender.id!==chrome.runtime.id)return;
  if(!sender.url?.startsWith('https://dashboard.babel.audio/') && (alpha || sender.url!==chrome.runtime.getURL('options.html')))return;
  void openWorkspace(alpha).then(()=>respond({ok:true}),e=>respond({ok:false,error:String(e.message)}));return true;
});
}
if(D1_CAN_OPT_IN||D1_LOCAL_BUILD)registerWorkspace();
// A connected Template Lab keeps its key script across updates.
if(!D1_LOCAL_BUILD)void ensureStudioScript().catch(error=>console.error('[babel-review] Template Lab script was not registered:',error));
