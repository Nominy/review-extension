import {requestD1} from '../../../shared/babel-inference/packages/babel-lfm3/src/d1-channel.mjs';
export async function __requestLocalD1(input,signal){
  signal.throwIfAborted();
  const ready=await chrome.runtime.sendMessage('babel:d1:open');
  if(!ready?.ok)throw Error(ready?.error??'Could not open the local D1 workspace.');
  return requestD1(input,signal);
}
