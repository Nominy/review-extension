# Babel Review Helper Privacy Policy

Last updated: 2026-11-19

Babel Review Helper is a browser extension used to help reviewers complete transcription review tasks in the Babel dashboard.

## Data the extension processes

The extension processes review-related information visible on `https://dashboard.babel.audio/*`, including review action payloads, reviewer comments, and workflow metadata required to generate or apply review feedback.

## How data is used

In the hosted workflows the extension sends the minimum workflow data required to the configured backend service so it can:

- generate category-specific review feedback
- create interactive review sessions in the Babel dashboard
- save reviewer comments during an interactive session
- finalize a review and return feedback for application inside Babel

Hosted Chrome Web Store workflows are locked to the production backend at `https://reviewgen.ovh`. If the reviewer explicitly selects Local D1 preview, review and grading inference run in an extension tab using a local model folder. The review data is not sent to Reviewgen or an external model provider and no grades or comments are applied. Babel's dashboard still makes its normal task requests. Model files are obtained separately by the user and checked locally.

## AI processing

The backend may use OpenRouter-backed language models to analyze review changes and generate template-backed feedback. This may include review text and related structured review metadata.

## Local storage

The extension stores settings in `chrome.storage.local`. Review snapshots remain in memory while the Babel page is open; startup clears legacy locally stored review snapshots. Interactive review feedback is applied directly to the Babel form.

## Babel Workflow Helper

When Babel Workflow Helper is installed, it can ask Review Helper for its version and settings, change those settings, and open the settings page. It sees only whether an OpenRouter key and model are saved, never the key or model itself. No other extension or website can send these requests.

## Logging and retention

The backend logs review analytics records, including original and reviewed transcript text, for review requests. These records support review history browsing. Operational session data is also stored as required for the interactive review workflow.

## Sharing

Data is processed only for the review-assistance workflow described above. It is not sold or shared for advertising.

## Contact

For operational questions about the extension deployment, contact the team responsible for the Babel Review Helper service.
