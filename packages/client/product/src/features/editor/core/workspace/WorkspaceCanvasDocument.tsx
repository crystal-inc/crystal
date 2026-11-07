import type { WorkspaceRef } from '@repo/workspace';
import {
  WorkspaceRuntimeProvider,
  useOptionalWorkspaceDocumentService,
} from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { useState, type ReactNode } from 'react';
import { LoadingIndicator } from '@/shared/components/LoadingTrack';
import { WorkspaceDoc } from '@repo/workspace';
import { awaitWorkspaceActionsIdle } from './workspaceActions';
import { useMountEffect } from '@repo/shared/react';
import { EditorContentPresentation } from './EditorSpaceContext';
import { WorkspaceDocProvider } from './WorkspaceDocContext';
import { CompleteWorkspaceDocumentHandoff } from './workspaceDocumentHandoff';
import {
  WorkspaceRealtimeProvider,
  useWorkspaceRealtimeConfiguration,
} from './WorkspaceRealtimeProvider';

/** Reuse authenticated hydration/permissions; local compositions use the canonical IDB pool. */
export function WorkspaceCanvasDocument({
  workspaceId,
  reference,
  loading = <LoadingIndicator label='Opening side workspace…' />,
  quiet = false,
  children,
}: {
  workspaceId: string;
  reference?: WorkspaceRef;
  loading?: ReactNode;
  quiet?: boolean;
  children: ReactNode;
}) {
  const realtime = useWorkspaceRealtimeConfiguration();
  const documents = useOptionalWorkspaceDocumentService();
  const fallback = (
    <EditorContentPresentation>
      {quiet ? null : loading}
    </EditorContentPresentation>
  );
  const ready = (
    <CompleteWorkspaceDocumentHandoff>
      {children}
    </CompleteWorkspaceDocumentHandoff>
  );
  if (reference) {
    if (!documents) {
      if (quiet) return null;
      return (
        <EditorContentPresentation>
          <p role='alert'>File services are unavailable.</p>
        </EditorContentPresentation>
      );
    }
    return (
      <WorkspaceRuntimeProvider
        reference={reference}
        service={documents}
        showLocalLibraryRecovery={false}
        fallback={fallback}
        offline={quiet ? () => null : renderOffline}
        failed={
          quiet
            ? () => null
            : reference.origin.kind === 'local'
              ? (error, retry) => renderFailure(error, retry, 'Retry file')
              : renderFailure
        }
      >
        {ready}
      </WorkspaceRuntimeProvider>
    );
  }
  if (!realtime)
    return (
      <LocalCanvasDocument
        key={workspaceId}
        workspaceId={workspaceId}
        fallback={fallback}
        quiet={quiet}
      >
        {ready}
      </LocalCanvasDocument>
    );
  return (
    <WorkspaceRealtimeProvider
      {...realtime}
      documentId={workspaceId}
      roomId={undefined}
      fallback={fallback}
      offline={quiet ? () => null : renderOffline}
      failed={quiet ? () => null : renderFailure}
    >
      {ready}
    </WorkspaceRealtimeProvider>
  );
}

function renderOffline(retry: () => void) {
  return (
    <EditorContentPresentation>
      <div>
        <p role='status'>Can&apos;t reach the side workspace.</p>
        <button type='button' onClick={retry}>
          Retry connection
        </button>
      </div>
    </EditorContentPresentation>
  );
}

function renderFailure(
  error: Error,
  retry: (() => void) | null,
  retryLabel = 'Retry connection',
) {
  return (
    <CompleteWorkspaceDocumentHandoff>
      <EditorContentPresentation>
        <div>
          <p role='alert'>{error.message}</p>
          {retry ? (
            <button type='button' onClick={retry}>
              {retryLabel}
            </button>
          ) : null}
        </div>
      </EditorContentPresentation>
    </CompleteWorkspaceDocumentHandoff>
  );
}

function LocalCanvasDocument({
  workspaceId,
  fallback,
  quiet,
  children,
}: {
  workspaceId: string;
  fallback: ReactNode;
  quiet: boolean;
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
  if (result instanceof Error) {
    if (quiet) return null;
    return (
      <EditorContentPresentation>
        <p role='alert'>{result.message}</p>
      </EditorContentPresentation>
    );
  }
  if (!result) return fallback;
  return <WorkspaceDocProvider value={result}>{children}</WorkspaceDocProvider>;
}
