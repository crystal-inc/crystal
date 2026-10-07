import { useState, type ReactNode } from 'react';
import { WorkspaceDoc } from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceDocProvider } from './WorkspaceDocContext';
import { useOptionalCanvasSession } from './CanvasSessionContext';
import {
  WorkspaceRealtimeProvider,
  useWorkspaceRealtimeConfiguration,
} from './WorkspaceRealtimeProvider';

/** Reuse authenticated hydration/permissions; local compositions use the canonical IDB pool. */
export function WorkspaceCanvasDocument({
  workspaceId,
  children,
}: {
  workspaceId: string;
  children: ReactNode;
}) {
  const realtime = useWorkspaceRealtimeConfiguration();
  const main = useOptionalCanvasSession();
  // A same-workspace request borrows the existing canonical owner rather than
  // acquiring another persistence/sync/history lifetime.
  if (main?.document.id === workspaceId)
    return (
      <WorkspaceDocProvider value={main.document}>
        {children}
      </WorkspaceDocProvider>
    );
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
      fallback={<p role='status'>Opening side workspace…</p>}
      offline={(retry) => (
        <div>
          <p role='status'>Can&apos;t reach the side workspace.</p>
          <button onClick={retry}>Retry connection</button>
        </div>
      )}
      failed={(error, retry) => (
        <div>
          <p role='alert'>{error.message}</p>
          {retry ? <button onClick={retry}>Retry connection</button> : null}
        </div>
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
    void WorkspaceDoc.open({ workspaceId }).then(
      (opened) => {
        document = opened;
        if (cancelled) void opened.destroy();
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
      if (document) void document.destroy();
    };
  });
  if (result instanceof Error) return <p role='alert'>{result.message}</p>;
  if (!result) return <p role='status'>Opening side workspace…</p>;
  return <WorkspaceDocProvider value={result}>{children}</WorkspaceDocProvider>;
}
