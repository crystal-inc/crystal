import { LocalLibraryRecovery } from '@/features/local-library/LocalLibraryRecovery';
import { LocalLibraryFailure } from '@/features/local-library/LocalLibraryFailure';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { LocalWorkspaceTransportScope } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceRef } from '@repo/workspace';
import {
  WorkspaceDocProvider,
  WorkspaceDocumentBindingProvider,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { OpenedWorkspace, WorkspaceDocumentService } from './types';
export function LocalWorkspaceRuntime({
  reference,
  service,
  children,
  fallback,
  failed,
}: {
  reference: WorkspaceRef;
  service: WorkspaceDocumentService;
  children: ReactNode;
  fallback?: ReactNode;
  failed?: (error: Error, retry: () => void) => ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <LocalWorkspaceAcquisition
      key={attempt}
      reference={reference}
      service={service}
      fallback={fallback}
      failed={failed}
      retry={() => setAttempt((value) => value + 1)}
    >
      {children}
    </LocalWorkspaceAcquisition>
  );
}
function LocalWorkspaceAcquisition({
  reference,
  service,
  children,
  fallback,
  failed,
  retry,
}: {
  reference: WorkspaceRef;
  service: WorkspaceDocumentService;
  children: ReactNode;
  fallback?: ReactNode;
  failed?: (error: Error, retry: () => void) => ReactNode;
  retry: () => void;
}) {
  const [result, setResult] = useState<OpenedWorkspace | Error | null>(null);
  useMountEffect(() => {
    const controller = new AbortController();
    let owned: OpenedWorkspace | undefined;
    const close = (resource: OpenedWorkspace) => {
      void resource.close().catch(() => {
        /* The document service retains failed drains for retry. */
      });
    };
    void service.open(reference, controller.signal).then(
      (resource) => {
        owned = resource;
        if (controller.signal.aborted) close(resource);
        else setResult(resource);
      },
      (error) => {
        if (!controller.signal.aborted)
          setResult(
            error instanceof Error
              ? error
              : new Error('Could not open local file', { cause: error }),
          );
      },
    );
    return () => {
      controller.abort();
      if (owned) close(owned);
    };
  });
  if (result instanceof Error)
    return reference.origin.kind === 'local' ? (
      <LocalLibraryRecovery origin={reference.origin} retry={retry} />
    ) : failed ? (
      failed(result, retry)
    ) : (
      <main>
        <p role='alert'>{result.message}</p>
        <button onClick={retry}>Retry</button>
      </main>
    );
  if (!result) return fallback ?? null;
  return (
    <AgentSessionProvider service={null}>
      <WorkspaceDocumentBindingProvider
        value={{ ref: result.ref, storage: result.storage }}
      >
        <LocalWorkspaceTransportScope>
          <WorkspaceDocProvider value={result.doc}>
            {children}
            <LocalLibraryFailure doc={result.doc} reference={result.ref} />
          </WorkspaceDocProvider>
        </LocalWorkspaceTransportScope>
      </WorkspaceDocumentBindingProvider>
    </AgentSessionProvider>
  );
}
