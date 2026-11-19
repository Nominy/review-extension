// Refresh the reviewed local runtime in the full parent checkout. CI uses the pinned archive,
// not a model download, a second private checkout, or remotely served executable code.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFile, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {build} from 'esbuild';
import {buildD1Workspace} from '../../../shared/babel-inference/packages/babel-lfm3/bench/build-d1-workspace.mjs';
import {ortLfm3WebGpuEntryPath} from '../../../shared/babel-inference/packages/babel-lfm3/src/assets.mjs';
import inventory from '../../../shared/babel-inference/packages/babel-lfm3/src/d1-assets.json' with {type:'json'};
const root=path.resolve(import.meta.dirname,'..'),stage=await mkdtemp(path.join(tmpdir(),'babel-store-d1-'));
const archive=path.join(root,'offline/store-d1.tgz'), require=createRequire(import.meta.url);
const {onnx}=require(path.resolve(path.dirname(ortLfm3WebGpuEntryPath),'../lib/onnxjs/ort-schema/protobuf/onnx.js'));
try{
  await buildD1Workspace(stage,path.join(root,'offline/decision-page.ts'));
  const dir=path.join(stage,'dist/d1'),notices=path.join(dir,'notices');await mkdir(notices);
  const license=await readFile(path.join(process.env.BABEL_D1_MODEL_DIR,'LICENSE'));
  if (createHash('sha256').update(license).digest('hex')!==inventory.files.find(f=>f[0]==='LICENSE')[2])throw Error('Wrong Liquid model license');
  const note=`Babel modified the ${inventory.model} decoder graph (${inventory.revision}) into layer subgraphs for tiled WebGPU inference. Weight files are unchanged and not redistributed. See the LFM Open License v1.0.`;
  await writeFile(path.join(notices,'LiquidAI-LICENSE.txt'),license);await writeFile(path.join(notices,'LiquidAI-NOTICE.txt'),note+'\n');
  const graphs=path.join(dir,'graphs');for(const name of await readdir(graphs)){if(!name.endsWith('.onnx'))continue;const target=path.join(graphs,name),model=onnx.ModelProto.decode(await readFile(target));model.docString=[note,model.docString].filter(Boolean).join('\n');await writeFile(target,onnx.ModelProto.encode(model).finish());}
  const deps=path.resolve(root,'../../shared/babel-inference/node_modules');
  await cp(path.join(root,'offline/notices'),notices,{recursive:true});
  for(const [source,name] of [[path.join(root,'LICENSE'),'Babel'],[path.join(deps,'@huggingface/tokenizers/LICENSE'),'HuggingFace-tokenizers'],[path.join(deps,'@noble/hashes/LICENSE'),'noble-hashes'],...['react','react-dom','scheduler','zustand'].map(n=>[path.join(root,'node_modules',n,'LICENSE'),n])])await copyFile(source,path.join(notices,name+'-LICENSE.txt'));
  await build({entryPoints:[path.join(root,'offline/inject.mjs')],outfile:path.join(dir,'request.mjs'),bundle:true,platform:'browser',format:'esm',target:'chrome130'});
  execFileSync('tar',['-czf',archive+'.tmp','-C',stage,'dist']);
  const hash=createHash('sha256').update(await readFile(archive+'.tmp')).digest('hex');await rename(archive+'.tmp',archive);await writeFile(archive+'.sha256',hash+'\n');console.log(`Frozen store D1 payload: ${hash}`);
}finally{await rm(stage,{recursive:true,force:true});await rm(archive+'.tmp',{force:true});}
