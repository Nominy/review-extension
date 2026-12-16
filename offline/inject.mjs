import {requestD1} from '../../../shared/babel-inference/packages/babel-lfm3/src/d1-channel.mjs';
// Evaluation stays in the foreground for native listening and human review.
export {requestD1 as __requestAlphaD1};
export async function __requestLocalD1(input,signal){
  signal.throwIfAborted();
  const ready=await chrome.runtime.sendMessage('babel:d1:open');
  if(!ready?.ok)throw Error(ready?.error??'Could not open the local D1 workspace.');
  return requestD1(input,signal);
}
