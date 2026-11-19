import {build} from 'esbuild';
import {copyFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildD1Workspace} from '../../../shared/babel-inference/packages/babel-lfm3/bench/build-d1-workspace.mjs';

export async function buildReviewerWorkspace(output){
  await buildD1Workspace(output,path.join(import.meta.dirname,'decision-page.ts'));
  const dir=path.join(output,'dist/d1');
  await Promise.all([copyFile(path.join(import.meta.dirname,'workspace.html'),path.join(dir,'index.html')),build({entryPoints:[fileURLToPath(new URL('../../../shared/babel-inference/packages/babel-lfm3/src/d1-install-worker.ts',import.meta.url))],outfile:path.join(dir,'model-install-worker.js'),bundle:true,platform:'browser',format:'esm',target:'chrome130'})]);
}
