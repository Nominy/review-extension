import { GRADE_CATEGORIES, GRADE_PREFIXES } from '@nominy/babel-babel-runtime';

export const TARGET_NEEDLES = [
  'claimNextReviewActionFromReviewQueue',
  'getReviewActionDataById',
  'submitTranscriptReviewAction'
] as const;

export const EVENT_SOURCE = 'babel-review-helper';
export const COMMAND_SOURCE = 'babel-review-overlay';
export const COMMAND_FETCH_REVIEW_ACTION = 'fetch-review-action-data';
export const COMMAND_FETCH_CURRENT_REVIEW_ACTION = 'fetch-current-review-action-data';
export const COMMAND_FETCH_TRANSCRIPTION_DIFF = 'fetch-transcription-diff';
export const COMMAND_PREFILL_REVIEWER_RATINGS = 'prefill-reviewer-ratings';
export const EVENT_REVIEW_ACTION_CAPTURED = 'review-action-captured';
export const EVENT_TRANSCRIPTION_DIFF_FETCHED = 'transcription-diff-fetched';

export const STORAGE_KEY_SESSIONS = 'babel.review.sessions.v1';
export const STORAGE_KEY_SETTINGS = 'babel.review.settings.v1';
export const STORAGE_KEY_SELECTED = 'babel.review.selected.v1';

export const MAGIC_BUTTON_ID = 'babel-review-magic-button';
export const MAGIC_STYLE_ID = 'babel-review-magic-style';

/** Lets Babel Workflow Helper find this extension on the page; see the Community Center hub channel. */
export const EXTENSION_ID_ATTR = 'data-babel-review-helper-extension-id';
export const EXTENSION_VERSION_ATTR = 'data-babel-review-helper-version';
export const HUB_MESSAGE_TYPE = 'babel-review-helper:hub';
export const HUB_PROTOCOL_VERSION = 1;
/** Babel Workflow Helper production and development IDs; keep equal to `externally_connectable.ids` in the manifest. */
export const HUB_SENDER_IDS: readonly string[] = ['dldjgploldmldipplklepcpjdjhehald', 'afpcopjodphibggidgicpjnkgnfhhemi'];

export const RATING_PREFIX_BY_CATEGORY: Record<string, string> = Object.fromEntries(
  GRADE_CATEGORIES.map((category, index) => [category, GRADE_PREFIXES[index]])
);
