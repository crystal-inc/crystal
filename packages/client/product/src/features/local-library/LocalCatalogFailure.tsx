import { useSyncExternalStore } from 'react';
import { getLocalWorkspaceCatalogBinding } from '@repo/workspace';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import { getOwnedLocalDocuments } from '@/features/workspace-runtime/workspaceDocumentService';
import { getClientHost } from '@/platform';
import { LocalLibraryFailureView } from './LocalLibraryFailure';
import { LocalLibraryLocation } from './LocalLibraryLocation';
import {
  capturePendingRecoveryDocuments,
  createPendingLocalRecovery,
} from './pendingLocalRecovery';
import { reportMissingRecoveryImages } from './reportMissingRecoveryImages';
import { saveLocalRecovery } from './saveLocalRecovery';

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
        const host = getClientHost().localLibrary;
        const { parts, missingOverrideImages } =
          await capturePendingRecoveryDocuments(
            host ? await getOwnedLocalDocuments(host, origin) : [],
            origin.accountId,
          );
        const bytes = await createPendingLocalRecovery([
          {
            kind: 'catalog',
            accountId: origin.accountId,
            libraryId: origin.libraryId,
            ...snapshot,
          },
          ...parts,
        ]);
        reportMissingRecoveryImages(
          await saveLocalRecovery(
            { bytes, missingOverrideImages },
            'Pending library changes.crystal-pending-recovery',
            'application/x-crystal-pending-recovery',
          ),
        );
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
