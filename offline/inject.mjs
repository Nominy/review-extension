// Only the offline build injects the extension-local port transport; the normal CI checkout needs no inference workspace.
export {requestD1 as __requestLocalD1} from '../../../shared/babel-inference/packages/babel-lfm3/src/d1-channel.mjs';
