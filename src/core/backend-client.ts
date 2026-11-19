import { keyedRequest } from './review-key';
import { requireHostedMode } from './local-d1';
import { createJsonClient, normalizeBaseUrl } from '@nominy/babel-extension-frontend';
import type {
  BabelDiffPayload,
  GeneratedReviewResponse,
  InputSnapshot,
  NormalizedReviewAction,
  ReviewSessionData,
  ReviewSessionFinalizeResponse,
  TemplateSearchResponse
} from './types';

export interface BackendTarget {
  backendBaseUrl: string;
  backendBaseUrlFallbacks: string[];
}

interface ReviewRequest extends BackendTarget {
  reviewActionId: string;
  original: NormalizedReviewAction;
  current: NormalizedReviewAction;
  babelDiff: BabelDiffPayload | null;
}

async function getClient({ backendBaseUrl, backendBaseUrlFallbacks }: BackendTarget) {
  await requireHostedMode();
  const baseCandidates = [...new Set([backendBaseUrl, ...backendBaseUrlFallbacks].map(normalizeBaseUrl).filter(Boolean))];
  return createJsonClient({
    getBaseCandidates: () => baseCandidates
  });
}

function reviewPayload({ reviewActionId, original, current, babelDiff }: ReviewRequest) {
  return { reviewActionId, original, current, babelDiff };
}

function sessionPath(sessionId: string, suffix: string): string {
  return `/api/review/sessions/${encodeURIComponent(sessionId)}/${suffix}`;
}

export async function generate(args: ReviewRequest): Promise<GeneratedReviewResponse> {
  return keyedRequest<GeneratedReviewResponse>(args.backendBaseUrl, '/api/review/generate', reviewPayload(args));
}

export async function submitTranscriptReviewActionAnalytics(
  args: ReviewRequest & {
    inputBoxes: InputSnapshot;
    aiReview: GeneratedReviewResponse['llm'] | null;
    metadata: Record<string, unknown>;
  }
): Promise<unknown> {
  return (await getClient(args)).post('/api/trpc/transcriptions.submitTranscriptReviewAction', {
    ...reviewPayload(args),
    inputBoxes: args.inputBoxes,
    aiReview: args.aiReview,
    metadata: args.metadata
  });
}

export async function createReviewSession(args: ReviewRequest): Promise<ReviewSessionData> {
  return keyedRequest<ReviewSessionData>(args.backendBaseUrl, '/api/review/sessions', reviewPayload(args));
}

export async function searchReviewTemplates(
  args: BackendTarget & {
    query: string;
    limit?: number;
  }
): Promise<TemplateSearchResponse> {
  const search = new URLSearchParams();
  search.set('q', args.query);
  if (Number.isFinite(args.limit)) {
    search.set('limit', String(args.limit));
  }
  return (await getClient(args)).get<TemplateSearchResponse>(`/api/review/templates/search?${search.toString()}`);
}

export async function saveReviewSessionComments(
  args: BackendTarget & {
    sessionId: string;
    sessionComment: string;
    cardComments: Record<string, string>;
  }
): Promise<ReviewSessionData> {
  return (await getClient(args)).post<ReviewSessionData>(sessionPath(args.sessionId, 'comments'), {
    sessionComment: args.sessionComment,
    cardComments: args.cardComments
  });
}

export async function updateReviewSessionCardTemplateMatch(
  args: BackendTarget & {
    sessionId: string;
    cardId: string;
    templateId: string;
  }
): Promise<ReviewSessionData> {
  return (await getClient(args)).post<ReviewSessionData>(
    sessionPath(args.sessionId, `cards/${encodeURIComponent(args.cardId)}/template-match`),
    { templateId: args.templateId }
  );
}

export async function clearReviewSessionCardTemplateMatch(
  args: BackendTarget & {
    sessionId: string;
    cardId: string;
  }
): Promise<ReviewSessionData> {
  return (await getClient(args)).post<ReviewSessionData>(
    sessionPath(args.sessionId, `cards/${encodeURIComponent(args.cardId)}/template-clear`),
    {}
  );
}

export async function finalizeReviewSession(
  args: BackendTarget & {
    sessionId: string;
    mode?: 'apply' | 'skip';
  }
): Promise<ReviewSessionFinalizeResponse> {
  return (await getClient(args)).post<ReviewSessionFinalizeResponse>(
    sessionPath(args.sessionId, 'finalize'),
    args.mode ? { mode: args.mode } : {}
  );
}

export async function generateReviewSessionSuggestions(
  args: BackendTarget & {
    sessionId: string;
  }
): Promise<ReviewSessionData> {
  return keyedRequest<ReviewSessionData>(args.backendBaseUrl, sessionPath(args.sessionId, 'template-suggestions'), {});
}

export async function decideReviewSessionSuggestion(
  args: BackendTarget & {
    sessionId: string;
    proposalId: string;
    decision: 'approved' | 'rejected';
  }
): Promise<ReviewSessionData> {
  return (await getClient(args)).post<ReviewSessionData>(
    sessionPath(args.sessionId, `template-suggestions/${encodeURIComponent(args.proposalId)}/decision`),
    { decision: args.decision }
  );
}
