import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { getClientHost, type LocalLibraryHandle } from '@/platform';
import { useOptionalProductRuntimeContext } from '@/features/product-access/ProductAccessProvider';
import { useAuthServices } from '@/features/auth/core/authServices';
import { useNavigation } from '@/navigation/RouterProvider';
import { LegacyLibraryClaim } from './LegacyLibraryClaim';
import {
  inspectLegacyLocalLibrary,
  type LegacyLibraryManifest,
} from './migrationManifest';
import { migrateLegacyLocalLibrary } from './migration';
export function LegacyLibraryMigrationEntry() {
  const context = useOptionalProductRuntimeContext();
  const catalog = useOptionalWorkspaceCatalog();
  const [open, setOpen] = useState(false);
  if (
    context?.kind !== 'online' ||
    catalog?.origin?.kind !== 'local' ||
    !getClientHost().localLibrary?.createMigration
  )
    return null;
  return (
    <>
      <button
        type='button'
        className='px-2 py-2 text-left text-label text-foreground-muted'
        onClick={() => setOpen(true)}
      >
        Import older local files
      </button>
      {open ? (
        <MigrationDialog
          accountId={context.access.userId}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
function MigrationDialog({
  accountId,
  onClose,
}: {
  accountId: string;
  onClose(): void;
}) {
  const { session, transitions } = useAuthServices();
  const { navigate } = useNavigation();
  const [owner] = useState(() => new AbortController());
  const [manifest, setManifest] = useState<LegacyLibraryManifest | null>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  useMountEffect(() => {
    void inspectLegacyLocalLibrary().then(
      (value) => {
        if (!owner.signal.aborted) setManifest(value);
      },
      (cause) => {
        if (!owner.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Could not read older local files.',
          );
      },
    );
    return () => owner.abort();
  });
  const confirm = () => {
    if (!manifest || pending) return;
    const current = session.getSnapshot();
    if (
      current.status !== 'authenticated' ||
      current.principal.userId !== accountId
    )
      return;
    setPending(true);
    setError(undefined);
    let target: LocalLibraryHandle | undefined;
    const operation = (async () => {
      const host = getClientHost();
      target = await host.localLibrary!.createMigration!(
        accountId,
        manifest.sourceId,
        manifest.revision,
      );
      const receipt = await migrateLegacyLocalLibrary({
        manifest,
        target,
        signal: owner.signal,
        claim: {
          sourceId: manifest.sourceId,
          sourceRevision: manifest.revision,
          accountId,
          confirmed: true,
          closedOtherInstances: true,
        },
      });
      owner.signal.throwIfAborted();
      await host.localLibraryIdentity?.remember({
        version: 1,
        accountId,
        libraryId: receipt.libraryId,
        verifiedAt: Date.now(),
      });
      return receipt;
    })();
    const drain = operation
      .then(
        () => undefined,
        () => undefined,
      )
      .then(async () => {
        await target?.close();
      });
    transitions?.retain(() => drain);
    void (async () => {
      try {
        const receipt = await operation;
        await drain;
        if (!owner.signal.aborted) {
          onClose();
          navigate({ screen: 'dashboard', libraryId: receipt.libraryId });
        }
      } catch (cause) {
        await drain.catch(() => {});
        if (!owner.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Import failed. The original files are still available.',
          );
      } finally {
        if (!owner.signal.aborted) setPending(false);
      }
    })();
  };
  const snapshot = session.getSnapshot();
  const accountName =
    snapshot.status === 'authenticated'
      ? snapshot.principal.email
      : 'Your account';
  return (
    <Dialog
      open
      onClose={onClose}
      ariaLabel='Import older local files'
      className='w-[min(520px,calc(100vw-32px))] p-6'
    >
      {manifest ? (
        <LegacyLibraryClaim
          accountName={accountName}
          pending={pending}
          error={error}
          onConfirm={confirm}
          onCancel={onClose}
        />
      ) : (
        <div className='flex flex-col gap-4'>
          <p role={error ? 'alert' : 'status'}>
            {error ??
              (manifest === null
                ? 'No older local files were found on this device.'
                : 'Looking for older local files…')}
          </p>
          <Button onClick={onClose}>Close</Button>
        </div>
      )}
    </Dialog>
  );
}
