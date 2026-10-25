import type { WorkspaceRef } from '@repo/workspace';
import {
  WorkspaceRuntimeProvider,
  useOptionalWorkspaceDocumentService,
} from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { useState, type ReactNode } from 'react';
import { WorkspaceDoc } from '@repo/workspace';
import { awaitWorkspaceActionsIdle } from './workspaceActions';
import { useMountEffect } from '@repo/shared/react';
import { EditorContentPresentation } from './EditorSpaceContext';
import { WorkspaceDocProvider } from './WorkspaceDocContext';
import {
  WorkspaceRealtimeProvider,
  useWorkspaceRealtimeConfiguration,
} from './WorkspaceRealtimeProvider';

/** Reuse authenticated hydration/permissions; local compositions use the canonical IDB pool. */
export function WorkspaceCanvasDocument({
  workspaceId,
  reference,
  children,
}: {
  workspaceId: string;
  reference?: WorkspaceRef;
  children: ReactNode;
}) {
  const realtime = useWorkspaceRealtimeConfiguration();
  const documents = useOptionalWorkspaceDocumentService();
  if (reference) {
    if (!documents)
      return (
        <EditorContentPresentation>
          <p role='alert'>File services are unavailable.</p>
        </EditorContentPresentation>
      );
    return (
      <WorkspaceRuntimeProvider
        reference={reference}
        service={documents}
        fallback={
          <EditorContentPresentation>
            <p role='status'>Opening side workspace…</p>
          </EditorContentPresentation>
        }
        failed={(error) => (
          <EditorContentPresentation>
            <p role='alert'>{error.message}</p>
          </EditorContentPresentation>
        )}
      >
        {children}
      </WorkspaceRuntimeProvider>
    );
  }
  if (!realtime)
    return (
      <LocalCanvasDocument key={workspaceId} workspaceId={workspaceId}>
        {children}
      </LocalCanvasDocument>
    );
  return (
    <WorkspaceRealtimeProvider
      {...realtime}
      documentId={workspaceId}
      roomId={undefined}
      fallback={
        <EditorContentPresentation>
          <p role='status'>Opening side workspace…</p>
        </EditorContentPresentation>
      }
      offline={(retry) => (
        <EditorContentPresentation>
          <div>
            <p role='status'>Can&apos;t reach the side workspace.</p>
            <button onClick={retry}>Retry connection</button>
          </div>
        </EditorContentPresentation>
      )}
      failed={(error, retry) => (
        <EditorContentPresentation>
          <div>
            <p role='alert'>{error.message}</p>
            {retry ? <button onClick={retry}>Retry connection</button> : null}
          </div>
        </EditorContentPresentation>
      )}
    >
      {children}
    </WorkspaceRealtimeProvider>
  );
}

function LocalCanvasDocument({
  workspaceId,
  children,
}: {
  workspaceId: string;
  children: ReactNode;
}) {
  const [result, setResult] = useState<WorkspaceDoc | Error | null>(null);
  useMountEffect(() => {
    let cancelled = false;
    let document: WorkspaceDoc | null = null;
    const release = async (opened: WorkspaceDoc) => {
      // The local pool lease also covers commands admitted behind external I/O.
      await awaitWorkspaceActionsIdle(opened);
      await opened.destroy();
    };
    void WorkspaceDoc.open({ workspaceId }).then(
      (opened) => {
        document = opened;
        if (cancelled) void release(opened);
        else setResult(opened);
      },
      (error: unknown) => {
        if (!cancelled)
          setResult(
            error instanceof Error
              ? error
              : new Error('Could not open side workspace.'),
          );
      },
    );
    return () => {
      cancelled = true;
      if (document) void release(document);
    };
  });
  if (result instanceof Error)
    return (
      <EditorContentPresentation>
        <p role='alert'>{result.message}</p>
      </EditorContentPresentation>
    );
  if (!result)
    return (
      <EditorContentPresentation>
        <p role='status'>Opening side workspace…</p>
      </EditorContentPresentation>
    );
  return <WorkspaceDocProvider value={result}>{children}</WorkspaceDocProvider>;
}
