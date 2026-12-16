import { build } from 'esbuild';
import { copyFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildD1Workspace } from '../../../shared/babel-inference/packages/babel-lfm3/bench/build-d1-workspace.mjs';

// Only the fields already published with the reviewed catalog may cross the Node/browser boundary.
// Never bundle the backend's filesystem loader or unrelated private prompt overrides.
async function reviewCatalog() {
  const root = process.env.REVIEW_PRIVATE_DATA_DIR;
  if (!root || !path.isAbsolute(root))
    throw Error('Set REVIEW_PRIVATE_DATA_DIR to the absolute path of the approved review data.');
  const read = async (file) => JSON.parse(await readFile(path.join(root, file), 'utf8'));
  const guide = 'src/shared/guidelines/source.json';
  const { revision, rules } = await read(guide);
  const { reviewInterpretation, grading } = await read('prompt-overrides.json');
  const data = {
    [guide]: { revision, rules: rules.map(({ slug, title, text, file }) => ({ slug, title, text, file })) },
    'prompt-overrides.json': { reviewInterpretation, grading }
  };
  for (const name of [
    'word-accuracy',
    'timestamp-accuracy',
    'punctuation-formatting',
    'tags-emphasis',
    'segmentation'
  ]) {
    const file = `src/apps/review/default-templates/${name}.json`;
    const { category, templates } = await read(file);
    data[file] = {
      category,
      templates: templates
        .filter((t) => t.enabled)
        .map(({ id, title, description, priority, plainEdits, decisionConcept, enabled }) => ({
          id,
          title,
          description,
          priority,
          plainEdits,
          decisionConcept,
          enabled
        }))
    };
  }
  const json = JSON.stringify(data);
  if (
    createHash('sha256').update(json).digest('hex') !==
    '00d2c06ef91e5f3a217be061ed28088a85961cee5cb8cd694380de3920797d7c'
  )
    throw Error(
      'Review catalog differs from the approved release snapshot. Review changes before updating the pin.'
    );
  return {
    name: 'review-catalog',
    setup(build) {
      build.onLoad({ filter: /[/\\]shared[/\\]private-data\.ts$/ }, () => ({
        contents: `const catalog = ${json};
        export const privateDataPath = name => name;
        export const privatePrompts = () => catalog['prompt-overrides.json'];
        export const readPrivateText = name => JSON.stringify(catalog[name]);`
      }));
    }
  };
}

export async function buildReviewerWorkspace(output) {
  await buildD1Workspace(output, path.join(import.meta.dirname, 'decision-page.ts'), [await reviewCatalog()]);
  const dir = path.join(output, 'dist/d1');
  await Promise.all([
    copyFile(path.join(import.meta.dirname, 'workspace.html'), path.join(dir, 'index.html')),
    build({
      entryPoints: [
        fileURLToPath(
          new URL('../../../shared/babel-inference/packages/babel-lfm3/src/d1-install-worker.ts', import.meta.url)
        )
      ],
      outfile: path.join(dir, 'model-install-worker.js'),
      bundle: true,
      platform: 'browser',
      format: 'esm',
      target: 'chrome130'
    })
  ]);
}
