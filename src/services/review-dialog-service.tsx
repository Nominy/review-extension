import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ReviewSessionData } from '../core/types';
import { ReviewWorkspace, type ReviewWorkspaceHandlers } from '../ui/review-workspace';
import { ensureReviewUiStyles } from '../ui/styles';
import { createReviewWorkspaceStore, type TemplateSearchState } from '../ui/review-workspace-store';

const ROOT_ID = 'babel-review-react-root';

function ensureRoot(): HTMLDivElement {
  let root = document.getElementById(ROOT_ID) as HTMLDivElement | null;
  if (root) {
    return root;
  }

  root = document.createElement('div');
  root.id = ROOT_ID;
  document.documentElement.appendChild(root);
  return root;
}

export function createReviewDialogService() {
  const store = createReviewWorkspaceStore();
  let root: Root | null = null;
  let handlers: ReviewWorkspaceHandlers | null = null;

  function ensureMounted(): void {
    ensureReviewUiStyles();
    if (!root) {
      root = createRoot(ensureRoot());
    }

    if (!handlers) {
      return;
    }

    root.render(<ReviewWorkspace {...handlers} store={store} />);
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && store.getState().open) {
      handlers?.onClose();
    }
  });

  return {
    mount(nextHandlers: ReviewWorkspaceHandlers): void {
      handlers = nextHandlers;
      ensureMounted();
    },
    openLoading(message: string): void {
      ensureMounted();
      store.getState().openLoading(message);
    },
    renderSession(session: ReviewSessionData, status = 'Ready.'): void {
      ensureMounted();
      store.getState().replaceSession(session, status);
    },
    setBusy(nextBusy: boolean, status?: string): void {
      store.getState().setBusy(nextBusy, status);
    },
    setStatus(message: string, isError = false): void {
      store.getState().setStatus(message, isError);
    },
    setTemplateSearchState(
      cardId: string,
      next: Partial<TemplateSearchState>
    ): void {
      store.getState().setTemplateSearchState(cardId, next);
    },
    clearTemplateSearchState(cardId: string): void {
      store.getState().clearTemplateSearchState(cardId);
    },
    close(): void {
      store.getState().close();
    },
    isOpen(): boolean {
      return store.getState().open;
    }
  };
}
