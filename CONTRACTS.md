# Contracts — Babel Review Helper

User-facing rules this repo guarantees. Every rule names the tests that guard it; those tests are named `contract <ID>: …` and fail if the rule breaks.
Changing, weakening or deleting a rule or its contract tests needs the user's explicit approval in the conversation (see AGENTS.md).

## C-TEXT-1 — Annotation text may be a string, a number or missing; numbers read as their digits
Segment text Babel delivers as a JSON number is reviewed as its digits (`content: 11` → "11", `0` → "0"); missing, null or non-text content reads as empty text, in saved and live transcripts alike.
Why: Babel started delivering digit-only segment text as JSON numbers; fixed in Review Helper 0.3.30 (fa55cac).
Guarded by:
- `tests/recording-audio.test.mjs` — `contract C-TEXT-1: digit-only segment text delivered as a JSON number keeps its text`

## C-TEXT-2 — Braces in transcript text are kept
Transcript text containing braces (`{laugh} {cough}}{x`) reaches review unchanged, including in streamed Babel responses.
Why: braces in streamed transcript text were not kept (4a22677).
Guarded by:
- `tests/recording-audio.test.mjs` — `contract C-TEXT-2: streamed frames keep brace pairs inside transcript text unchanged`

## C-CAPTURE-1 — Review sees the reviewer's current transcript without touching Babel's page
Magic Review reviews the current native transcript, including unsaved Slate edits and deletions, while Babel's own page receives its network responses unchanged; the live transcript is never laid over an L1 reference or another task.
Why: review must judge what the reviewer sees now, and must never alter Babel's data (README: Automatic Review Grader).
Guarded by:
- `tests/page-bridge-current-review-id.test.mjs` — `contract C-CAPTURE-1: current native workbench annotations overlay capture without changing the caller network response`
- `tests/page-bridge-current-review-id.test.mjs` — `contract C-CAPTURE-1: native overlay is never attached to an unrelated task response`
- `tests/page-bridge-current-review-id.test.mjs` — `contract C-CAPTURE-1: current capture includes pending native Slate raw text and tag before debounce without mutating committed annotations`
- `tests/page-bridge-current-review-id.test.mjs` — `contract C-CAPTURE-1: current capture includes pending native Slate empty live text before debounce without mutating committed annotations`
- `tests/page-bridge-current-review-id.test.mjs` — `contract C-CAPTURE-1: current capture includes pending native Slate unchanged text before debounce without mutating committed annotations`
- `tests/recording-audio.test.mjs` — `contract C-CAPTURE-1: committed native annotations replace saved current content including deletions without changing recordings`
- `tests/recording-audio.test.mjs` — `contract C-CAPTURE-1: live transcript never overlays an L1 reference or a different task capture`

## C-BASE-1 — Magic Review compares the open task with its stable L1 reference
Every Magic Review click reviews the L2 task currently open in Babel (even without `reviewActionId` in the URL, ignoring stale stored state) against its level-1 reference; an L0 or other non-L1 capture is never used as the original.
Why: reviews against the wrong task or an L0 baseline produce wrong feedback and grades (README: Automatic Review Grader).
Guarded by:
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-BASE-1: Magic Review discovers current L2 without a URL reviewActionId and ignores stale stored state`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-BASE-1: Magic Review recomputes live current review state on every click in one runtime`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-BASE-1: interactive Magic Review sends L1-as-original and never promotes a non-L1 current capture to original`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-BASE-1: page bridge stable-base discovery selects level 1 rather than L0 or minimum level`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-BASE-1: L0 references are rejected instead of being graded as a stable L1 baseline`

## C-STALE-1 — Stale results are never applied
Feedback and grades are not applied when the reviewer navigated away, the evidence changed during generation, or the review was closed; late answers for a closed session or another review never replace the current one.
Why: README guarantee "Navigation, changed evidence and readonly controls prevent stale application" (ba64646, 7f0f492).
Guarded by:
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-STALE-1: a fresh snapshot changed during generation rejects both comments and grades`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-STALE-1: Magic Review rejects navigation while the baseline is being fetched`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-STALE-1: closing an interactive review while finalization awaits grades prevents application`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-STALE-1: late suggestions response cannot resurrect a closed interactive session`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-STALE-1: late template response cannot resurrect a closed interactive session`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-STALE-1: late unrelated current and L1 captures do not replace the active comparison`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-STALE-1: a late transcript diff of another review is never sent with the current review`

## C-COMMENTS-1 — Reviewer comments are never lost
Comments typed in the review dialog are saved even when the reviewer decides a suggestion, navigates to another task or claims the next task in place before autosave; if saving fails, finalization stops and a retry sends the kept comments.
Why: unsaved comments were dropped by session updates and navigation (9f1b9db, 6f4ef7f, 8e12d76).
Guarded by:
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-COMMENTS-1: failed comment autosave blocks finalization and successful retry sends the retained comments`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-COMMENTS-1: a suggestion decision keeps comment edits that were not autosaved yet`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-COMMENTS-1: navigating to another task saves comment edits still waiting for autosave`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-COMMENTS-1: claiming the next task in place closes the previous review dialog and saves its pending comments`

## C-GRADE-1 — One grade at a time, only for a real grade input
A page can run only one grade at a time: further grade requests while one runs are refused with "Another grade is already running", and a grade input that is not a JSON object is refused; neither reaches the backend or spends the key.
Why: the grader bridge spent the user's key on every page request (7c80a43).
Guarded by:
- `tests/grader-addon-service.test.mjs` — `contract C-GRADE-1: a burst of page grade requests reaches the backend once`
- `tests/grader-addon-service.test.mjs` — `contract C-GRADE-1: a grade input that is not a JSON object is refused without reaching the backend`

## C-GRADE-2 — Grades follow comments, and grading failures block application
With the Review Grader installed, Magic Review generates feedback while grading runs and applies grades after comments; a grading failure is reported and blocks feedback application, and an interactive refresh replaces failed grading before finalization.
Why: README: Automatic Review Grader.
Guarded by:
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-GRADE-2: Magic Review generates feedback while grading is pending and applies grades after comments`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-GRADE-2: failed grading prevents feedback application and reports the failure`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-GRADE-2: interactive refresh replaces failed grading and finalization waits for the replacement`

## C-GRADE-3 — Grade errors surface, and unanswered Grader runs are cancelled
A slow grade reports the real grading error instead of "Review Grader didn't respond"; when the Grader never answers a run, the user is told to run Magic Review again and that run is cancelled in the Grader.
Why: grade errors were hidden behind a missing-Grader message and abandoned runs kept going (8b816ac, 2c3a976).
Guarded by:
- `tests/grader-addon-service.test.mjs` — `contract C-GRADE-3: a slow grade reports the Helper request timeout instead of a missing Grader`
- `tests/grader-addon-service.test.mjs` — `contract C-GRADE-3: a Grader that never answers prepare is told to cancel that run`

## C-TEMPLATE-1 — Template searches never hang or answer the wrong search
Refreshing a review clears template searches it left loading, and a search started before removing a match never answers a later search on that card.
Why: template searches stayed loading or returned old results after resets (7f0f492, 199873a, 2c3a976).
Guarded by:
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-TEMPLATE-1: refreshing the review clears a template search the old session left loading`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-TEMPLATE-1: a template search started before removing a match cannot answer the next search`

## C-LAB-1 — Templates Lab works with the saved key on localhost
Templates Lab replays with the reviewer's saved OpenRouter key on its own page origin, including `http://localhost` and `http://127.0.0.1` on any port, whatever backend address is saved in settings.
Why: 7c80a43 pinned the Lab key to the configured backend origin, which broke localhost Lab use; reverted in 266b674.
Guarded by:
- `tests/lab-key.test.mjs` — `contract C-LAB-1: Templates Lab on a local origin replays with the saved key whatever backend address is configured`

## C-KEY-1 — The OpenRouter key goes only to Reviewgen or a local backend
Paid requests use the latest saved key, are refused without a key, and send it only in a header to `https://reviewgen.ovh`, to Template Lab's address `https://studio.reviewgen.ovh`, or to a local `http://localhost`/`http://127.0.0.1` backend, never to other origins or paths.
Why: the key is the reviewer's paid OpenRouter credential (README: Install and build). The studio address was added at the user's request when Template Lab moved to it (2026-11-19).
Guarded by:
- `tests/review-key.test.mjs` — `contract C-KEY-1: paid calls read the latest separate key and reject missing keys and untrusted origins`

## C-KEY-2 — Any OpenRouter model ID can be chosen
The Review model field accepts any OpenRouter model ID and sends it unchanged; Clef Omni and Jev are suggestions, and a blank field uses the backend default.
Why: README: Install and build ("suggestions, not restrictions").
Guarded by:
- `tests/review-key.test.mjs` — `contract C-KEY-2: free-form model choice is preserved without restricting it to suggestions`

## C-BACKEND-1 — Release builds talk only to reviewgen.ovh
The store build is locked to `https://reviewgen.ovh` with minimum permissions; its server address is not shown or changeable, including through Workflow Helper's Community Center.
Why: README: release build "is locked to https://reviewgen.ovh, and excludes local backend controls".
Guarded by:
- `tests/hub.test.mjs` — `contract C-BACKEND-1: release builds keep server addresses out of the schema and refuse to change them`
- `tests/manifest.test.mjs` — `contract C-BACKEND-1: release manifest matches package version and minimum permissions`

## C-BACKEND-2 — Only absolute http(s) server addresses are kept
Server addresses without an `http://` or `https://` scheme are dropped from settings instead of being resolved against the Babel page.
Why: scheme-less addresses sent review requests to Babel itself (6a8fa02).
Guarded by:
- `tests/runtime-config.test.mjs` — `contract C-BACKEND-2: server URLs without an http(s) scheme are not kept, since fetch would resolve them against the Babel page`

## C-BACKEND-3 — A review session stays on the backend that created it
Comments, decisions, suggestions, template searches and matches, and finalization go to the backend that created the session, never to a fallback.
Why: a fallback answered "not found" and hid the real failure (c2e5e50, a2c5167).
Guarded by:
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-BACKEND-3: session requests stay on the backend that created the session instead of failing over`

## C-SETTINGS-1 — Saved settings apply at once and are shown as stored
Settings saved on the options page apply to already open review tabs and survive startup cleanup, and the options form shows exactly what was stored.
Why: saved settings did not reach open tabs or the form (693c34d, 705ab90, ab9bc05).
Guarded by:
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-SETTINGS-1: settings saved on the options page apply to an already open review tab`
- `tests/magic-review-stable-baseline.test.mjs` — `contract C-SETTINGS-1: captures preserve options changes after startup clears legacy review snapshots`
- `tests/runtime-config.test.mjs` — `contract C-SETTINGS-1: settings saved elsewhere reach subscribers sanitized, and other storage changes are ignored`
- `tests/runtime-config.test.mjs` — `contract C-SETTINGS-1: saving settings returns exactly what was stored so the options form can show it`

## C-REFRESH-1 — A long refresh timeout never fails refreshes at once
A refresh timeout above the browser timer limit waits the longest possible time instead of expiring immediately.
Why: browsers fire over-limit timers at once, failing every review refresh (61da4b8).
Guarded by:
- `tests/runtime-config.test.mjs` — `contract C-REFRESH-1: a refresh timeout beyond the browser timer limit stays the longest wait instead of expiring at once`

## C-HUB-1 — Workflow Helper's Community Center finds and answers Review Helper
The page is marked with Review Helper's ID and version, and only Babel Workflow Helper (dev and release IDs) gets answers: `ping` returns the version and `openOptions` opens the settings page; other extensions and messages get no answer.
Why: Review Helper 0.3.29 answers Workflow Helper's Community Center (e2bb188).
Guarded by:
- `tests/hub.test.mjs` — `contract C-HUB-1: manifest lets only Babel Workflow Helper connect, in both builds and the unpacked root manifest`
- `tests/hub.test.mjs` — `contract C-HUB-1: other extensions and unrelated messages get no answer`
- `tests/hub.test.mjs` — `contract C-HUB-1: ping answers with the extension version for both Helper builds`
- `tests/hub.test.mjs` — `contract C-HUB-1: openOptions opens the full settings page`
- `tests/hub.test.mjs` — `contract C-HUB-1: the content script marks the page with its ID and version, and does nothing without a runtime`

## C-HUB-2 — Community Center edits settings safely and never reveals the key
Community Center shows the saved settings with only the status of the OpenRouter key and model, never their values; updates are validated and saved exactly as the options page saves them, and refused updates save nothing.
Why: Review Helper 0.3.29 Community Center settings (e2bb188).
Guarded by:
- `tests/hub.test.mjs` — `contract C-HUB-2: the schema shows saved settings and only the status of the key and model`
- `tests/hub.test.mjs` — `contract C-HUB-2: updates are validated, saved through the settings normalizer, and return the fresh schema`

## C-D1-1 — Offline decision failures cannot send evidence or keys to a hosted model
The separate local D1 build refuses hosted review, grade and replay requests, even with an OpenRouter key saved. Its workspace previews local results for human review; a failed local request is not automatically retried remotely.
Guarded by:
- `tests/review-key.test.mjs` — `contract C-D1-1: offline review, grading and Lab requests cannot use a saved hosted key`

## C-D1-2 — Store users must explicitly choose local preview
Existing and new profiles retain their hosted workflow unless the reviewer selects Local D1 preview. In that mode a saved API key cannot send review, grade or Lab replay evidence to a hosted backend. The mode does not apply model suggestions to the form.
Guarded by:
- `tests/review-key.test.mjs` — `contract C-D1-2: opting in blocks hosted decisions with a saved key; opting out restores hosted review`

## C-D1-3 — Chrome installs and verifies the reviewer model on opt-in
Choosing Local D1 opens the workspace and downloads only the pinned text assets. A paused download resumes from saved parts. Corrupt or incomplete model data is never activated; an installed model reopens without a model-server connection.
Guarded by:
- `tests/d1-install.test.mjs` — `contract C-D1-3: a resumed range starts at its saved offset and corrupt model data is never activated`
