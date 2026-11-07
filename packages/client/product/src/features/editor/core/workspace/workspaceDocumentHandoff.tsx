import { createContext, use, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import type { EditorPaneContent } from './EditorSpaceContext';

type Release = () => void;
export type RetainWorkspaceDocument = () => Release | undefined;

export const RetainWorkspaceDocumentContext = createContext<{
  document: WorkspaceDoc;
  retain: RetainWorkspaceDocument;
} | null>(null);

export function useRetainWorkspaceDocument(document: WorkspaceDoc) {
  const owner = use(RetainWorkspaceDocumentContext);
  return owner?.document === document ? owner.retain : undefined;
}

const ReleaseHandoff = createContext<Release | undefined>(undefined);

/** Keep the chooser's document alive until the opened tab borrows it. */
export function handoffWorkspaceDocument(
  content: EditorPaneContent,
  release: Release,
): EditorPaneContent {
  let pending: Release | undefined = release;
  const finish = () => {
    const retained = pending;
    pending = undefined;
    retained?.();
  };
  return {
    ...content,
    render: <ReleaseHandoff value={finish}>{content.render}</ReleaseHandoff>,
    close() {
      finish();
      content.close();
    },
  };
}

export function CompleteWorkspaceDocumentHandoff({
  children,
}: {
  children?: ReactNode;
}) {
  const release = use(ReleaseHandoff);
  useMountEffect(() => release?.());
  return children;
}
