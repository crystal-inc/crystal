import { captureLocalRecoveryUpdate } from './recoveryImages';
import { getOwnedLocalDocuments } from '@/features/workspace-runtime/workspaceDocumentService';
import type { PendingRecoveryPart } from './pendingLocalRecovery';
import { useSyncExternalStore } from 'react';
import { getLocalWorkspaceCatalogBinding } from '@repo/workspace';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import { getClientHost } from '@/platform';
import { LocalLibraryFailureView } from './LocalLibraryFailure';
import { LocalLibraryLocation } from './LocalLibraryLocation';
import { createPendingLocalRecovery } from './pendingLocalRecovery';
export function LocalCatalogFailure() {
  const context = useOptionalWorkspaceCatalog();
  const binding = context
    ? getLocalWorkspaceCatalogBinding(context.catalog)
    : undefined;
  const error = useSyncExternalStore(
    binding?.subscribe ?? (() => () => {}),
    () => binding?.getSnapshot().error ?? null,
  );
  if (!error || !binding?.origin) return null;
  const origin = binding.origin;
  return (
    <LocalLibraryFailureView
      error={error}
      retry={async () => {
        await binding.flush();
        const host = getClientHost().localLibrary;
        if (host)
          for (const { doc } of await getOwnedLocalDocuments(host, origin))
            await doc.flushPersistence();
      }}
      recover={async () => {
        const snapshot = await binding.captureRecovery();
        const parts: PendingRecoveryPart[] = [
          {
            kind: 'catalog',
            accountId: origin.accountId,
            libraryId: origin.libraryId,
            ...snapshot,
          },
        ];
        const host = getClientHost().localLibrary;
        if (host)
          for (const { doc, ref } of await getOwnedLocalDocuments(host, origin))
            parts.push({
              kind: 'document',
              accountId: origin.accountId,
              libraryId: origin.libraryId,
              workspaceId: ref.workspaceId,
              update: await captureLocalRecoveryUpdate(doc),
            });
        const bytes = await createPendingLocalRecovery(parts);
        if (
          (await getClientHost().files.save(
            bytes,
            'Pending library changes.crystal-pending-recovery',
            'application/x-crystal-pending-recovery',
          )) === 'failed'
        )
          throw Error('Recovery copy could not be written');
      }}
    />
  );
}
export function CurrentLocalLibraryLocation() {
  const context = useOptionalWorkspaceCatalog();
  const origin = context?.origin;
  const recovery = getClientHost().localLibrary?.recovery;
  return origin?.kind === 'local' && recovery ? (
    <LocalLibraryLocation
      reveal={() => recovery.reveal(origin.accountId, origin.libraryId)}
    />
  ) : null;
}
