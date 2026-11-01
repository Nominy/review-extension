import { createContext, useContext, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ReviewSessionData, TemplateSearchResult } from '../core/types';

export type TemplateSearchState = {
  query: string;
  loading: boolean;
  error: string;
  results: TemplateSearchResult[];
};

export type ReviewWorkspaceState = {
  open: boolean;
  busy: boolean;
  loading: boolean;
  error: boolean;
  status: string;
  session: ReviewSessionData | null;
  sessionCommentDraft: string;
  cardCommentDrafts: Record<string, string>;
  expandedRows: Record<string, boolean>;
  templateSearch: Record<string, TemplateSearchState>;
  suggestionsExpanded: boolean;
  templateSearchOpen: Record<string, boolean>;
};

export type ReviewWorkspaceActions = {
  openLoading: (message: string) => void;
  replaceSession: (session: ReviewSessionData, status?: string) => void;
  setBusy: (busy: boolean, status?: string) => void;
  setStatus: (message: string, isError?: boolean) => void;
  close: () => void;
  toggleExpandedRow: (cardId: string) => void;
  setSessionCommentDraft: (value: string) => void;
  setCardCommentDraft: (cardId: string, value: string) => void;
  setTemplateSearchState: (cardId: string, next: Partial<TemplateSearchState>) => void;
  clearTemplateSearchState: (cardId: string) => void;
  toggleSuggestionsExpanded: () => void;
  setTemplateSearchOpen: (cardId: string, open: boolean) => void;
  toggleAllRows: (expanded: boolean) => void;
};

export type ReviewWorkspaceStore = StoreApi<ReviewWorkspaceState & ReviewWorkspaceActions>;

export const DEFAULT_TEMPLATE_SEARCH_STATE: TemplateSearchState = {
  query: '',
  loading: false,
  error: '',
  results: []
};

const ReviewWorkspaceStoreContext = createContext<ReviewWorkspaceStore | null>(null);

function commentsFromSession(session: ReviewSessionData | null): {
  sessionCommentDraft: string;
  cardCommentDrafts: Record<string, string>;
} {
  return {
    sessionCommentDraft: session?.comments?.sessionComment || '',
    cardCommentDrafts: { ...(session?.comments?.cardComments || {}) }
  };
}

const INITIAL_STATE: ReviewWorkspaceState = {
  open: false,
  busy: false,
  loading: false,
  error: false,
  status: 'Ready.',
  session: null,
  sessionCommentDraft: '',
  cardCommentDrafts: {},
  expandedRows: {},
  templateSearch: {},
  suggestionsExpanded: true,
  templateSearchOpen: {}
};

export function createReviewWorkspaceStore(): ReviewWorkspaceStore {
  return createStore<ReviewWorkspaceState & ReviewWorkspaceActions>((set) => ({
    ...INITIAL_STATE,
    openLoading: (message) => set({ ...INITIAL_STATE, open: true, busy: true, loading: true, status: message }),
    replaceSession: (session, status = 'Ready.') =>
      set({
        open: true,
        busy: false,
        loading: false,
        error: false,
        status,
        session,
        ...commentsFromSession(session)
      }),
    setBusy: (busy, status) => set({ busy, ...(status ? { status } : {}), ...(busy ? {} : { loading: false }) }),
    setStatus: (message, isError = false) =>
      set((state) => ({
        status: message,
        error: isError,
        ...(isError ? { busy: false, loading: false } : { open: state.open || !!state.session })
      })),
    close: () =>
      set({
        open: false,
        busy: false,
        loading: false,
        error: false,
        status: 'Ready.'
      }),
    toggleExpandedRow: (cardId) =>
      set((state) => ({
        expandedRows: {
          ...state.expandedRows,
          [cardId]: !state.expandedRows[cardId]
        }
      })),
    setSessionCommentDraft: (value) => set({ sessionCommentDraft: value }),
    setCardCommentDraft: (cardId, value) =>
      set((state) => ({
        cardCommentDrafts: {
          ...state.cardCommentDrafts,
          [cardId]: value
        }
      })),
    setTemplateSearchState: (cardId, next) =>
      set((state) => ({
        templateSearch: {
          ...state.templateSearch,
          [cardId]: {
            ...(state.templateSearch[cardId] || DEFAULT_TEMPLATE_SEARCH_STATE),
            ...next
          }
        }
      })),
    clearTemplateSearchState: (cardId) =>
      set((state) => {
        const templateSearch = { ...state.templateSearch };
        delete templateSearch[cardId];
        return { templateSearch };
      }),
    toggleSuggestionsExpanded: () =>
      set((state) => ({
        suggestionsExpanded: !state.suggestionsExpanded
      })),
    setTemplateSearchOpen: (cardId, open) =>
      set((state) => ({
        templateSearchOpen: {
          ...state.templateSearchOpen,
          [cardId]: open
        }
      })),
    toggleAllRows: (expanded) =>
      set((state) => {
        const next: Record<string, boolean> = {};
        if (expanded) {
          (state.session?.cards || []).forEach((card) => {
            const id = String(card.id || card.changeIndex);
            next[id] = true;
          });
        }
        return { expandedRows: next };
      })
  }));
}

export function ReviewWorkspaceStoreProvider(props: {
  store: ReviewWorkspaceStore;
  children: ReactNode;
}) {
  return (
    <ReviewWorkspaceStoreContext.Provider value={props.store}>
      {props.children}
    </ReviewWorkspaceStoreContext.Provider>
  );
}

export function useReviewWorkspaceSelector<T>(
  selector: (state: ReviewWorkspaceState & ReviewWorkspaceActions) => T
): T {
  const store = useContext(ReviewWorkspaceStoreContext);
  if (!store) {
    throw new Error('Review workspace store is missing.');
  }
  return useStore(store, selector);
}
