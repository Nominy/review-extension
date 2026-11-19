# Chrome Web Store Data Disclosure Summary

## What the extension accesses

- Babel review page content on `https://dashboard.babel.audio/*`
- Review action request and response payloads needed to assemble the review state
- Reviewer-entered comments that the extension writes back into the Babel review form
- Extension settings stored locally in `chrome.storage.local`

## What leaves the browser in hosted release workflows

- Current review action payloads required for:
  - `POST /api/review/generate`
  - `POST /api/review/sessions`
  - related interactive session endpoints
- Reviewer comments saved during interactive review sessions
- Final review application commands sent to the production backend
- On every submitted review: the original and reviewed transcripts, Babel's diff, the review form fields (grades and comments), the AI review result if any, and request metadata (`POST /api/trpc/transcriptions.submitTranscriptReviewAction`)
- Only after the user presses Connect Template Lab in settings and accepts Chrome's prompt: Lab replay requests with the saved OpenRouter key to `https://studio.reviewgen.ovh`, the backend's Template Lab address

## What does not leave the browser by default in the release build

- Localhost or user-defined backend endpoints
- Anything from a submitted review while Local D1 preview is selected
- Optional development sourcemaps
- Selecting Local D1 preview keeps model inputs and results in extension-owned browser contexts. It requires no model API key and never falls back to a hosted model. Saving that selection opens the workspace, which downloads the pinned 1.59 GB text model from Hugging Face; those requests carry no review data.

## Server-side processing

- The production backend may send review text to OpenRouter in order to classify review changes and suggest template matches.
- The backend always writes review analytics records, including the original and reviewed transcript text, to its process log; no configuration switch disables this logging.

## Retention and access

- Extension settings remain in the browser under `chrome.storage.local`.
- Interactive review session data is stored by the backend for the workflow to function.
- History browsing reads these backend analytics logs.

## Chrome disclosure guidance

- Single purpose: assist Babel reviewers with transcription review comments.
- Remote code: none.
- Localhost access in the store build: none.
- User data sale/transfer for advertising: none.
