# Babel Review Helper

## Install and build

Requires Node.js 22.14+ and the shared platform at `../../shared/babel-extension-platform`. Initialize the parent checkout with `git submodule update --init --recursive` first.

From this directory:

```sh
npm --prefix ../../shared/babel-extension-platform ci
npm ci
npm run build:dev
```

Load `build/dev/` unpacked in `chrome://extensions`. Set the backend address and your OpenRouter key in extension settings. The **Review model** field accepts any OpenRouter decision-model ID; Clef Omni and Jev are suggestions, not restrictions. Your entry is sent unchanged for review classification, grading and Lab replays. Leave it blank to use the backend's `REVIEW_DECISION_MODEL` (default `cloudflare/clef-omni`). Free-form template authoring uses the server's separate writing model. For local work, run the [backend](../review-backend/README.md) and use `http://127.0.0.1:3001`. Reload the extension and refresh Babel and Templates Lab after rebuilding.

Template Lab's production address is `https://studio.reviewgen.ovh`. Review Helper is not installed for that site: **Connect Template Lab** in settings asks Chrome for it (optional `scripting` and host permission) and registers the Lab key script there, so Lab replays use the saved key. Reviewers who never press it get no permission prompt (`src/core/lab-studio.ts`).

```sh
npm run build:release
npm run build:zip
```

The release build goes to `build/release/`, is locked to `https://reviewgen.ovh`, and excludes local backend controls. The ZIP goes to `.artifacts/babel-review-helper-<version>.zip`. Build and packaging commands do not bump versions.

**Optional local preview (0.3.32+):** In extension options select **Default workflow → Local D1 preview (experimental) → Save**. Chrome opens the workspace and downloads the pinned 1.59 GB text model. No CLI, account, API key or folder selection. Pause/resume or remove it in the workspace. Magic Review opens the workspace when needed. After installation, model inference works offline with WebGPU (`shader-f16`); the Babel dashboard still needs its own connection. No form filling or cloud fallback. Save Interactive or Fast to return to hosted review; installing an update alone never starts the download.

All builds unpack the same SHA-pinned `offline/store-d1.tgz` (runtime and catalog, no weights). To refresh the workspace after changes to inference, the installer or Library, use the full parent checkout, set `BABEL_D1_MODEL_DIR` to the verified D1 revision directory and `REVIEW_PRIVATE_DATA_DIR` to the absolute path of the approved review data, then run `npm run prepare:store-d1`. The build rejects changes to the published review catalog. Ordinary builds and CI do not need either directory.

The optional [offline D1 build](../../README.md#experimental-on-device-decision-models) is an extension-local WebGPU preview. Magic Review compares the current task against its L1 reference and displays proposed findings and grades in the open D1 workspace. It does not fill the feedback form, send review analytics, contact the review backend, or use hosted Lab history. Store and ordinary dev builds retain their existing behavior.

D1 sees the complete guide and an addressed state record for each edit/grade in its current batch. Response IDs alone are not visible to the model. Only provable plain-surface edits narrow the offered catalog; equivalent descriptions share one answer code and return the higher-priority template ID. A “no template proposed” result is not confirmation that the transcript is correct. Head interventions and answer-code balancing are diagnostics only: neither passed the full-guide quality gate. The extension uses the original weights and one readout per question.

## Alpha Eval (Russian)

On the supported `EN-Alpha-Eval` work page, the two-column toolbar uses the original player, answer controls and Submit. Disable the standalone Eval and Two Columns extensions first. Modes start off; press Esc or click the active mode to stop.

- **Quiz Mode** needs no model. Listen, then use **1** for Yes, **2** for No, **3** to go back and **R** to replay. The fourth answer triggers native Submit. For question four, Yes means robotic or fake.
- For D1, open the toolbar settings, check **Enable local audio** and keep the workspace open. Chrome 130+ with WebGPU `shader-f16` is required. The encoder adds 511 MB to the shared 1.59 GB model. Both downloads can be paused and removed independently. Enabling audio does not switch the Magic Review workflow.
- **Semi-Auto** fills confident answers but never submits. **Auto** submits only when all four answers are confident. An unresolved, missing, invalid or below-threshold score leaves that question blank, sounds an alert and requires manual submission. The threshold defaults to 65% of the original three-way probability. These scores are not measured accuracy. Check recommendations in Semi-Auto before using Auto.
- **9** or **Numpad9** activates an enabled native Submit outside Quiz after listening and completing all answers. Changes to the task, source or answers invalidate pending recommendations.

The recording (up to 60 seconds / 20 MB) comes from Babel. Inference and [Library example retrieval](LIBRARY-RULES.md) run locally, without a model API key or hosted fallback.

## Automatic Review Grader

With the [Review Grader](../babel-review-grader-extension/README.md) addon installed, Magic Review generates grades alongside feedback and applies them after comments; interactive refreshes regenerate grades. The status above Magic Review shows addon readiness, progress, and failures. Grading failures block comment application; without the addon, Magic Review continues with comments only.

Configure the OpenRouter key in Review Helper and use a backend with `/api/review/grade`. Reload both extensions and refresh the dashboard after updating.

Review compares the stable L1 reference with the current native transcript, including unsaved Slate text and annotation metadata. Navigation, changed evidence and readonly controls prevent stale application. Interactive finalization also stops if reviewer comments could not be saved; retry keeps those comments.

Review owns a lease on the shared native feedback-draft hydration gate. The gate waits for Babel's feedback field definitions to commit before delivering the unchanged draft response, preserving saved comments and ratings on cold reload without requiring Babel Helper. Babel Helper's `feedbackDraftRestore` switch controls its own lease only: turning it off does not disable protection while Review remains active. With Helper alone and that switch off, native behavior is unchanged. Navigation/disposal releases pending holds; the gate never rewrites response bodies or replaces another extension's fetch wrapper.

## Community Center

Babel Workflow Helper's Community Center lists Review Helper and edits its settings. The content script marks `<html>` with `data-babel-review-helper-extension-id` and `data-babel-review-helper-version`. The background worker answers `chrome.runtime.sendMessage` only from the Helper IDs in `externally_connectable.ids` (`src/core/constants.ts` and `scripts/build-config.mjs` must match). Messages use `{ type: 'babel-review-helper:hub', version: 1, operation }`:

- `ping` → `{ ok: true, version }`
- `settingsSchema` → `{ ok: true, schema }` with the default workflow and refresh timeout, plus server addresses in dev builds only. The OpenRouter key and model appear only as status lines, never their values.
- `settingsUpdate` `{ key, value }` → validated, saved through the options-page normalizer, `{ ok: true, schema }` or `{ ok: false, error }`.
- `openOptions` → opens this settings page, `{ ok: true }`.

## Checks

```sh
npm run typecheck
npm test
```

Browser checks use the [shared browser setup](../../shared/babel-extension-platform/README.md#browser-checks).

[CONTRACTS.md](CONTRACTS.md) lists the user-facing rules these checks guard (`contract C-…` tests); see [AGENTS.md](AGENTS.md) before changing one.

## Publish

Follow the [store checklist](docs/chrome-store-release.md), [data disclosure](docs/chrome-store-data-disclosure.md), [privacy policy](docs/privacy-policy.md), and [listing copy](docs/chrome-store-listing.md).

Run `npm run version:patch` and commit `manifest.json`, `package.json`, and `package-lock.json` before merging. CI does not bump versions. The version must exceed the store's published and submitted versions.

Push to `main` creates a GitHub prerelease `v<version>`. To publish, manually run `.github/workflows/deploy-review-interceptor-extension.yml` on that commit with `version=<version>` and `confirm=PUBLISH <version>`. The tag must still be a prerelease pointing at the selected commit. `publish_type` defaults to `STAGED_PUBLISH`; `replace_pending_submission` cancels a pending review. A successful publish promotes the prerelease.

Required Actions secrets: `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`, `CWS_PUBLISHER_ID`, `CWS_EXTENSION_ID`. Optional fallback: `CWS_ACCESS_TOKEN`.
Build workflows also require `BABEL_EXTENSION_PLATFORM_SSH_KEY` (a read-only deploy key for the private shared repository) and repository variable `BABEL_EXTENSION_PLATFORM_REF` (its published 40-character commit SHA). Both CI and release jobs use the same pinned checkout action.

For local publishing, copy `.env.cws.example` to ignored `.env.cws.local` and fill the credentials. Seed repository secrets with `node scripts/setup-github-secrets.mjs OWNER/REPO`; publish locally with `npm run publish:cws`.
