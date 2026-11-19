import { buildExtension, defineExtensionBuild } from '@nominy/babel-extension-build';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { createManifest, getBuildConfig } from './scripts/build-config.mjs';

const ROOT = resolve(import.meta.dirname);
const watch = process.argv.includes('--watch');
const flavorArgIndex = process.argv.findIndex((item) => item === '--flavor');
const flavor =
  flavorArgIndex >= 0 && process.argv[flavorArgIndex + 1]
    ? process.argv[flavorArgIndex + 1]
    : 'dev';

const buildConfig = getBuildConfig(flavor);
const buildDir = resolve(ROOT, 'build', buildConfig.flavor);
const distDir = resolve(buildDir, 'dist');

function ensureDirectory(path) {
  mkdirSync(path, { recursive: true });
}

function cleanBuildDirectory() {
  rmSync(buildDir, { recursive: true, force: true });
  ensureDirectory(distDir);
}

function copyStaticFiles() {
  const staticFiles = ['options.html'];
  for (const file of staticFiles) {
    cpSync(resolve(ROOT, file), resolve(buildDir, file));
  }

  for (const relativeIconPath of Object.values(buildConfig.icons)) {
    const source = resolve(ROOT, 'assets', relativeIconPath);
    const target = resolve(buildDir, relativeIconPath);
    ensureDirectory(dirname(target));
    cpSync(source, target);
  }
}

function writeManifest() {
  const manifest = createManifest(buildConfig.flavor);
  writeFileSync(resolve(buildDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

function prepareBuildDirectory() {
  cleanBuildDirectory();
  copyStaticFiles();
  writeManifest();
}

function syncRootUnpackedDist() {
  if (buildConfig.flavor !== 'dev' || watch) {
    return;
  }

  const rootDistDir = resolve(ROOT, 'dist');
  rmSync(rootDistDir, { recursive: true, force: true });
  cpSync(distDir, rootDistDir, { recursive: true });
  console.log('Synced dev dist into root dist for local unpacked loading');
}


const config = defineExtensionBuild({
  watch,
  sharedOptions: {
    minify: buildConfig.minify,
    sourcemap: buildConfig.sourcemap,
    target: 'chrome114',
    format: 'iife',
    ...(buildConfig.flavor === 'offline' ? {inject:[resolve(ROOT,'offline/inject.mjs')]} : {}),
    ...(buildConfig.flavor === 'release' ? {inject:[resolve(distDir,'d1/request.mjs')]} : {}),
    logLevel: 'info',
    define: {
      __BABEL_STORE_D1__: JSON.stringify(buildConfig.flavor === 'release'),
      __BABEL_LOCAL_D1__: JSON.stringify(buildConfig.flavor === 'offline'),
      __DEFAULT_BACKEND_BASE_URL__: JSON.stringify(buildConfig.defaultBackendBaseUrl),
      __DEFAULT_BACKEND_BASE_URL_FALLBACKS__: JSON.stringify(buildConfig.defaultBackendBaseUrlFallbacks),
      __ALLOW_BACKEND_OVERRIDES__: JSON.stringify(buildConfig.allowBackendOverrides),
      __ENABLE_SUBMIT_ANALYTICS__: JSON.stringify(buildConfig.enableSubmitAnalytics)
    }
  },
  tasks: [
    { entryPoints: ['src/content/lab-key.ts'], outfile: resolve(distDir, 'content', 'lab-key.js') },
    {
      entryPoints: ['src/background/entry.ts'],
      outfile: resolve(distDir, 'background', 'entry.js')
    },
    {
      entryPoints: ['src/content/entry.ts'],
      outfile: resolve(distDir, 'content', 'entry.js')
    },
    {
      entryPoints: ['src/content/page-bridge.ts'],
      outfile: resolve(distDir, 'content', 'page-bridge.js')
    },
    {
      entryPoints: ['src/options/entry.tsx'],
      outfile: resolve(distDir, 'options', 'entry.js')
    }
  ],
  async prepare() {
    prepareBuildDirectory();
    if (buildConfig.flavor === 'offline') {
      const { buildD1Workspace } = await import('../../shared/babel-inference/packages/babel-lfm3/bench/build-d1-workspace.mjs');
      await buildD1Workspace(buildDir,resolve(ROOT,'offline/decision-page.ts'));
    } else if (buildConfig.flavor === 'release') {
      const archive=resolve(ROOT,'offline/store-d1.tgz');
      if(createHash('sha256').update(readFileSync(archive)).digest('hex')!==readFileSync(archive+'.sha256','utf8').trim())throw Error('Store D1 payload checksum mismatch.');
      execFileSync('tar',['-xzf',archive,'-C',buildDir]);
    }
  },
  afterBuild() {
    const createdFiles = readdirSync(buildDir, { withFileTypes: true }).map((entry) => entry.name);
    if (!existsSync(resolve(buildDir, 'manifest.json'))) {
      throw new Error(`Missing generated manifest for ${buildConfig.flavor} build.`);
    }
    syncRootUnpackedDist();
    console.log(`Built ${buildConfig.flavor} extension into ${buildDir}`);
    console.log(`Top-level outputs: ${createdFiles.join(', ')}`);
  },
  watchMessage: `Watching ${buildConfig.flavor} extension bundles in ${buildDir}...`
});

await buildExtension(config);
