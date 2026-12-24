import { LocalLibraryRecovery } from '@/features/local-library/LocalLibraryRecovery';
import { OpenOwnLibrary } from '@/features/local-library/OpenOwnLibrary';
import { isForeignLibraryError } from '@/features/local-library/localLibraryOpenError';
import { LocalLibraryFailure } from '@/features/local-library/LocalLibraryFailure';
import { LocalWorkspaceTransportScope } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceRef } from '@repo/workspace';
import {
  WorkspaceDocProvider,
  WorkspaceDocumentBindingProvider,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  LocalWorkspaceOpenError,
  type OpenedWorkspace,
  type WorkspaceDocumentService,
} from './types';
export function LocalWorkspaceRuntime({
  reference,
  service,
  children,
  fallback,
  failed,
  showLocalLibraryRecovery = true,
}: {
  reference: WorkspaceRef;
  service: WorkspaceDocumentService;
  children: ReactNode;
  fallback?: ReactNode;
  failed?: (error: Error, retry: () => void) => ReactNode;
  showLocalLibraryRecovery?: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <LocalWorkspaceAcquisition
      key={attempt}
      reference={reference}
      service={service}
      fallback={fallback}
      failed={failed}
      showLocalLibraryRecovery={showLocalLibraryRecovery}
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
  showLocalLibraryRecovery,
  retry,
}: {
  reference: WorkspaceRef;
  service: WorkspaceDocumentService;
  children: ReactNode;
  fallback?: ReactNode;
  failed?: (error: Error, retry: () => void) => ReactNode;
  showLocalLibraryRecovery: boolean;
  retry: () => void;
}) {
  const [result, setResult] = useState<OpenedWorkspace | Error | null>(null);
  useMountEffect(() => {
    const controller = new AbortController();
    let owned: OpenedWorkspace | undefined;
    const closeWhenAborted = () => {
      if (!owned || !controller.signal.aborted) return;
      const resource = owned;
      owned = undefined;
      void resource.close().catch(() => {
        /* The document service retains failed drains for retry. */
      });
    };
    void service.open(reference, controller.signal).then(
      (resource) => {
        owned = resource;
        if (controller.signal.aborted) closeWhenAborted();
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
      closeWhenAborted();
    };
  });
  // A file of another account's library is no failure: open this account's own.
  if (result instanceof Error && isForeignLibraryError(result))
    return <OpenOwnLibrary />;
  if (result instanceof Error)
    return showLocalLibraryRecovery && reference.origin.kind === 'local' ? (
      <LocalLibraryRecovery
        origin={reference.origin}
        scope={
          result instanceof LocalWorkspaceOpenError ? result.scope : 'file'
        }
        retry={retry}
      />
    ) : failed ? (
      failed(result, retry)
    ) : (
      <main>
        <p role='alert'>{result.message}</p>
        <button onClick={retry}>Retry</button>
      </main>
    );
  if (!result) return fallback ?? null;
  const resource = result;
  return (
    <WorkspaceDocumentBindingProvider
      value={{ ref: resource.ref, storage: resource.storage }}
    >
      <LocalWorkspaceTransportScope>
        <WorkspaceDocProvider value={resource.doc}>
          {children}
          <LocalLibraryFailure doc={resource.doc} />
        </WorkspaceDocProvider>
      </LocalWorkspaceTransportScope>
    </WorkspaceDocumentBindingProvider>
  );
}
