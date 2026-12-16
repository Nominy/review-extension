import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const PACKAGE_JSON_PATH = resolve(ROOT, 'package.json');

const packageJson = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8').replace(/^\uFEFF/, ''));

const SHARED_DESCRIPTION =
  'Review helper for Babel transcription reviews with guided review sessions and one-click feedback application.';

const SHARED_CONTENT_MATCHES = ['https://dashboard.babel.audio/*'];
const SHARED_PERMISSIONS = ['storage'];
/** Babel Workflow Helper production and development IDs; keep equal to HUB_SENDER_IDS in src/core/constants.ts. */
const HUB_SENDER_IDS = ['dldjgploldmldipplklepcpjdjhehald', 'afpcopjodphibggidgicpjnkgnfhhemi'];
const BACKGROUND_SERVICE_WORKER = 'dist/background/entry.js';

const FLAVOR_CONFIG = {
  offline: {
    flavor: 'offline',
    extensionName: 'Babel Review Helper (Local D1 Preview)',
    artifactBaseName: 'babel-review-helper-offline',
    description: 'Preview local WebGPU review findings and grades. No review backend or cloud model.',
    defaultBackendBaseUrl: '', defaultBackendBaseUrlFallbacks: [],
    hostPermissions: [...SHARED_CONTENT_MATCHES],
    allowBackendOverrides: false, enableSubmitAnalytics: false, minify: true, sourcemap: false
  },
  dev: {
    flavor: 'dev',
    extensionName: 'Babel Review Helper (Dev)',
    artifactBaseName: 'babel-review-helper-dev',
    description: `${SHARED_DESCRIPTION} Development build with configurable backend endpoints.`,
    defaultBackendBaseUrl: 'https://reviewgen.ovh',
    defaultBackendBaseUrlFallbacks: ['http://127.0.0.1:3001', 'http://localhost:3001'],
    hostPermissions: [
      'https://dashboard.babel.audio/*',
      'https://reviewgen.ovh/*',
      'http://127.0.0.1/*',
      'http://localhost/*'
    ],
    allowBackendOverrides: true,
    enableSubmitAnalytics: true,
    minify: false,
    sourcemap: true
  },
  release: {
    flavor: 'release',
    extensionName: 'Babel Review Helper',
    artifactBaseName: 'babel-review-helper',
    description: SHARED_DESCRIPTION,
    defaultBackendBaseUrl: 'https://reviewgen.ovh',
    defaultBackendBaseUrlFallbacks: [],
    hostPermissions: ['https://dashboard.babel.audio/*', 'https://reviewgen.ovh/*'],
    allowBackendOverrides: false,
    // Every submitted review is reported so it appears in Template Lab's recent tasks; never in Local D1 mode.
    enableSubmitAnalytics: true,
    minify: true,
    sourcemap: false
  }
};

export function getPackageVersion() {
  return String(packageJson.version || '').trim();
}

export function getBuildConfig(flavor = 'dev') {
  const normalizedFlavor = String(flavor || 'dev').trim();
  const config = FLAVOR_CONFIG[normalizedFlavor];
  if (!config) {
    throw new Error(`Unknown build flavor: ${normalizedFlavor}`);
  }

  const version = getPackageVersion();
  if (!version) {
    throw new Error('package.json version is required.');
  }

  return {
    ...config,
    version,
    permissions: [...SHARED_PERMISSIONS],
    contentMatches: [...SHARED_CONTENT_MATCHES],
    hubSenderIds: [...HUB_SENDER_IDS],
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png'
    }
  };
}

export function createManifest(flavor = 'dev') {
  const config = getBuildConfig(flavor);
  return {
    manifest_version: 3,
    name: config.extensionName,
    version: config.version,
    description: config.description,
    permissions: [...config.permissions],
    host_permissions: [...config.hostPermissions],
    // Template Lab's own address: asked for only when the reviewer connects it in settings (src/core/lab-studio.ts).
    ...(flavor === 'offline' ? {} : { optional_permissions: ['scripting'], optional_host_permissions: ['https://studio.reviewgen.ovh/*'] }),
    icons: { ...config.icons },
    action: {
      default_title: config.extensionName,
      default_icon: { ...config.icons }
    },
    options_page: flavor === 'offline' ? 'dist/d1/index.html' : 'options.html',
    content_security_policy: {
      extension_pages: `script-src 'self' 'wasm-unsafe-eval'; object-src 'none'` +
        (flavor === 'dev' ? '' : `; connect-src 'self' https://huggingface.co https://*.hf.co${flavor==='release'?' https://reviewgen.ovh https://dashboard.babel.audio':''}`)
    },
    background: { service_worker: BACKGROUND_SERVICE_WORKER },
    externally_connectable: { ids: [...config.hubSenderIds] },
    content_scripts: [
      ...(flavor === 'offline' ? [] : [{ matches: ['https://reviewgen.ovh/templates-lab*', ...(flavor === 'dev' ? ['http://127.0.0.1/templates-lab*', 'http://localhost/templates-lab*'] : [])], js: ['dist/content/lab-key.js'], run_at: 'document_idle' }]),
      {
        // document_start: the page bridge must patch fetch/XHR before Babel claims a queue task during page load.
        matches: [...config.contentMatches],
        js: ['dist/content/entry.js'],
        run_at: 'document_start'
      },
      // Babel can enter a project without navigating the document. Both adapters gate on the live route.
      { matches: [...config.contentMatches], world: 'MAIN', js: ['dist/content/alpha-native.js'], run_at: 'document_idle' },
      { matches: [...config.contentMatches], js: ['dist/content/alpha-eval.js'], css: ['dist/content/alpha-eval.css'], run_at: 'document_idle' }
    ],
    web_accessible_resources: [
      {
        resources: ['dist/content/page-bridge.js'],
        matches: [...config.contentMatches]
      }
    ]
  };
}

export function assertManifestMatchesFlavor(manifest, flavor = 'dev') {
  const config = getBuildConfig(flavor);
  const expectedManifest = createManifest(flavor);

  if (manifest.manifest_version !== 3) {
    throw new Error('Manifest must use MV3.');
  }

  if (manifest.version !== config.version) {
    throw new Error(`Manifest version ${manifest.version} does not match package version ${config.version}.`);
  }

  if (manifest.name !== config.extensionName) {
    throw new Error(`Manifest name ${manifest.name} does not match expected ${config.extensionName}.`);
  }

  if (JSON.stringify(manifest.permissions || []) !== JSON.stringify(expectedManifest.permissions)) {
    throw new Error(`Unexpected permissions for ${flavor} manifest.`);
  }

  if (JSON.stringify(manifest.host_permissions || []) !== JSON.stringify(expectedManifest.host_permissions)) {
    throw new Error(`Unexpected host permissions for ${flavor} manifest.`);
  }

  if (manifest.background?.service_worker !== expectedManifest.background.service_worker) {
    throw new Error(`Manifest background must be ${expectedManifest.background.service_worker}.`);
  }

  if (JSON.stringify(manifest.externally_connectable || null) !== JSON.stringify(expectedManifest.externally_connectable)) {
    throw new Error('Manifest must let only Babel Workflow Helper connect from outside.');
  }

  const resources =
    manifest.web_accessible_resources?.flatMap((entry) => (Array.isArray(entry.resources) ? entry.resources : [])) || [];

  if (resources.some((resource) => String(resource).includes('.map'))) {
    throw new Error('Manifest must not expose sourcemaps as web accessible resources.');
  }

  if (flavor === 'release') {
    const hostPermissions = manifest.host_permissions || [];
    if (hostPermissions.some((item) => /localhost|127\.0\.0\.1/i.test(String(item)))) {
      throw new Error('Release manifest must not include localhost permissions.');
    }
    if (String(manifest.name).includes('(Dev)')) {
      throw new Error('Release manifest must not contain dev branding.');
    }
  }
}
