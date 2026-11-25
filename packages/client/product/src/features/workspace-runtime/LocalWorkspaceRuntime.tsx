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
  RetainWorkspaceDocumentContext,
  type RetainWorkspaceDocument,
} from '@/features/editor/core/workspace/workspaceDocumentHandoff';
import type { OpenedWorkspace, WorkspaceDocumentService } from './types';
import { awaitWorkspaceFill, WorkspaceFillError } from './workspaceFills';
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
  const [result, setResult] = useState<
    | {
        resource: OpenedWorkspace;
        retain: RetainWorkspaceDocument;
      }
    | Error
    | null
  >(null);
  useMountEffect(() => {
    const controller = new AbortController();
    let owned: OpenedWorkspace | undefined;
    let holds = 0;
    const closeWhenIdle = () => {
      if (!owned || !controller.signal.aborted || holds > 0) return;
      const resource = owned;
      owned = undefined;
      void resource.close().catch(() => {
        /* The document service retains failed drains for retry. */
      });
    };
    const retain = () => {
      if (controller.signal.aborted) return;
      holds++;
      let retained = true;
      return () => {
        if (!retained) return;
        retained = false;
        holds--;
        closeWhenIdle();
      };
    };
    // A file still being filled (a web import) opens once it is filled.
    void awaitWorkspaceFill(reference.workspaceId)
      .then(() => {
        controller.signal.throwIfAborted();
        return service.open(reference, controller.signal);
      })
      .then(
        (resource) => {
          owned = resource;
          if (controller.signal.aborted) closeWhenIdle();
          else setResult({ resource, retain });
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
      closeWhenIdle();
    };
  });
  // A file of another account's library is no failure: open this account's own.
  if (result instanceof Error && isForeignLibraryError(result))
    return <OpenOwnLibrary />;
  if (result instanceof Error)
    return showLocalLibraryRecovery &&
      reference.origin.kind === 'local' &&
      !(result instanceof WorkspaceFillError) ? (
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
  const { resource, retain } = result;
  return (
    <WorkspaceDocumentBindingProvider
      value={{ ref: resource.ref, storage: resource.storage }}
    >
      <LocalWorkspaceTransportScope>
        <WorkspaceDocProvider value={resource.doc}>
          <RetainWorkspaceDocumentContext
            value={{ document: resource.doc, retain }}
          >
            {children}
          </RetainWorkspaceDocumentContext>
          <LocalLibraryFailure doc={resource.doc} reference={resource.ref} />
        </WorkspaceDocProvider>
      </LocalWorkspaceTransportScope>
    </WorkspaceDocumentBindingProvider>
  );
}
