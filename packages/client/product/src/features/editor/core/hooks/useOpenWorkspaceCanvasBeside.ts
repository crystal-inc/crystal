import {
  persistWorkspaceRef,
  parseStoredWorkspaceRef,
  storedWorkspaceRefKey,
  type StoredWorkspaceRef,
} from '@/features/workspace-runtime/storedWorkspaceRef';
import type { WorkspaceRef } from '@repo/workspace';
import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { z } from 'zod';
import { createElement } from 'react';
import { decodeCanvasViewSnapshot } from '../workspace/canvasViewSnapshot';
import type { SavedEditorTab } from '../storage/editorSpaceStorage';
import type { ReactNode } from 'react';
import { createWorkspaceCanvasViewState } from '../workspace/workspaceCanvasViewState';
import {
  useEditorSpace,
  type EditorPaneContent,
} from '../workspace/EditorSpaceContext';
import type {
  EditorViewDescriptor,
  CanvasResourceDescriptor,
} from '../editor-space/editorSpace';

export interface WorkspaceCanvasRequest {
  readonly workspaceId: string;
  readonly reference?: WorkspaceRef;
  readonly pageId?: string;
  readonly descriptor: EditorViewDescriptor<CanvasResourceDescriptor>;
  readonly signal: AbortSignal;
  readonly viewState: ReturnType<typeof createWorkspaceCanvasViewState>;
}

const resourceSchema = z.object({
  kind: z.literal('canvas'),
  key: z.string().min(1),
  workspaceId: z.string().min(1),
  pageId: z.string().min(1).optional(),
  reference: z.unknown().optional(),
});
const stateSchema = z.object({
  pageId: z.string().min(1).nullable(),
  snapshot: z.unknown(),
});

/** Canvas is a local persistence extension: the generic container does not acquire documents. */
export function restoreWorkspaceCanvasContent(
  saved: SavedEditorTab,
  render: (request: WorkspaceCanvasRequest) => ReactNode,
  resolveReference?: (saved: StoredWorkspaceRef | string) => WorkspaceRef,
): EditorPaneContent | null {
  const resource = resourceSchema.safeParse(saved.descriptor.resource);
  if (!resource.success) return null;
  const { workspaceId, pageId } = resource.data;
  let reference: WorkspaceRef | undefined;
  let stored: StoredWorkspaceRef | undefined;
  let unavailable = false;
  if (resource.data.reference !== undefined) {
    try {
      stored = parseStoredWorkspaceRef(resource.data.reference);
      if (stored.workspaceId !== workspaceId) return null;
    } catch {
      return null;
    }
  }
  try {
    if (stored) {
      if (!resolveReference) unavailable = true;
      else reference = resolveReference(stored);
    } else if (resolveReference) reference = resolveReference(workspaceId);
  } catch {
    unavailable = true;
  }
  stored ??= reference ? persistWorkspaceRef(reference) : undefined;
  const resourceKey = stored ? storedWorkspaceRefKey(stored) : workspaceId;
  const state = stateSchema.safeParse(saved.viewState);
  const candidatePageId =
    pageId ?? (state.success ? (state.data.pageId ?? undefined) : undefined);
  const initial = state.success
    ? decodeCanvasViewSnapshot(
        state.data.snapshot,
        workspaceId,
        candidatePageId,
      )
    : undefined;
  const resolvedPageId = pageId ?? initial?.pageId ?? candidatePageId;
  const controller = new AbortController();
  const descriptor: EditorViewDescriptor<CanvasResourceDescriptor> = {
    viewId: saved.descriptor.viewId,
    paneId: saved.descriptor.paneId,
    resource: {
      kind: 'canvas',
      workspaceId,
      pageId: resolvedPageId,
      reference: stored,
      key: resolvedPageId ? `${resourceKey}:${resolvedPageId}` : resourceKey,
    },
  };
  const request: WorkspaceCanvasRequest = {
    workspaceId,
    reference,
    pageId: resolvedPageId,
    descriptor,
    signal: controller.signal,
    viewState: createWorkspaceCanvasViewState(resolvedPageId, initial),
  };
  return {
    adapter: {
      descriptor,
      signal: request.signal,
      canvasSession: request.viewState.getSession,
      captureViewState: request.viewState.capture,
      subscribeViewState: request.viewState.subscribe,
      commands: {},
      release() {},
    },
    title: saved.title ?? workspaceId,
    render: unavailable
      ? createElement(
          'p',
          { role: 'status' },
          'This file is currently unavailable. Reopen this tab after reconnecting.',
        )
      : render(request),
    close: () => controller.abort(),
  };
}

/** Resource action owns its request lifetime; the rendering adapter acquires the document. */
export function useOpenWorkspaceCanvasBeside(
  render: (request: WorkspaceCanvasRequest) => ReactNode,
) {
  const editor = useEditorSpace();
  const documents = useOptionalWorkspaceDocumentService();
  return (
    workspace: WorkspaceRef | string,
    pageId?: string,
    title?: string,
  ) => {
    const reference = typeof workspace === 'string' ? undefined : workspace;
    const workspaceId = reference?.workspaceId ?? (workspace as string);
    if (!editor) return;
    const content = restoreWorkspaceCanvasContent(
      {
        descriptor: {
          viewId: crypto.randomUUID(),
          paneId: 'side',
          resource: {
            kind: 'canvas',
            reference: reference ? persistWorkspaceRef(reference) : undefined,
            workspaceId,
            pageId,
            key: pageId ? `${workspaceId}:${pageId}` : workspaceId,
          },
        },
        title: title ?? workspaceId,
        viewState: null,
      },
      render,
      documents ? (saved) => documents.restore(saved) : undefined,
    );
    if (content) editor.open(content);
  };
}
