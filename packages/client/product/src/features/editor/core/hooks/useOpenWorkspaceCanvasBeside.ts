import { z } from 'zod';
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
});
const stateSchema = z.object({
  pageId: z.string().min(1).nullable(),
  snapshot: z.unknown(),
});

/** Canvas is a local persistence extension: the generic container does not acquire documents. */
export function restoreWorkspaceCanvasContent(
  saved: SavedEditorTab,
  render: (request: WorkspaceCanvasRequest) => ReactNode,
): EditorPaneContent | null {
  const resource = resourceSchema.safeParse(saved.descriptor.resource);
  if (!resource.success) return null;
  const { workspaceId, pageId } = resource.data;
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
      key: resolvedPageId ? `${workspaceId}:${resolvedPageId}` : workspaceId,
    },
  };
  const request: WorkspaceCanvasRequest = {
    workspaceId,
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
    render: render(request),
    close: () => controller.abort(),
  };
}

/** Resource action owns its request lifetime; the rendering adapter acquires the document. */
export function useOpenWorkspaceCanvasBeside(
  render: (request: WorkspaceCanvasRequest) => ReactNode,
) {
  const editor = useEditorSpace();
  return (workspaceId: string, pageId?: string, title?: string) => {
    if (!editor) return;
    const content = restoreWorkspaceCanvasContent(
      {
        descriptor: {
          viewId: crypto.randomUUID(),
          paneId: 'side',
          resource: {
            kind: 'canvas',
            workspaceId,
            pageId,
            key: pageId ? `${workspaceId}:${pageId}` : workspaceId,
          },
        },
        title: title ?? workspaceId,
        viewState: null,
      },
      render,
    );
    if (content) editor.open(content);
  };
}
