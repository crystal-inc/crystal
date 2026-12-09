import { useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import {
  createLocalWorkspaceCatalog,
  type WorkspaceRef,
} from '@repo/workspace';
import { useOptionalAuthTransitions } from '@/features/auth/core/authServices';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { getClientHost, type LocalLibraryHandle } from '@/platform';
import {
  importLocalRecovery,
  inspectLocalRecovery,
} from './importLocalRecovery';
import { reportMissingRecoveryImages } from './reportMissingRecoveryImages';
/** Recovery is an explicit import; everyday writes stay automatic. */
export function LocalRecoveryImport() {
  const scope = useOptionalWorkspaceCatalog(),
    transitions = useOptionalAuthTransitions(),
    navigation = useNavigation();
  const [selection, setSelection] = useState<{
      name: string;
      bytes: Uint8Array;
    }>(),
    [error, setError] = useState<string>(),
    [busy, setBusy] = useState(false);
  const origin = scope?.origin;
  if (!scope || origin?.kind !== 'local' || !transitions) return null;
  const pick = async () => {
    setError(undefined);
    const picked = await getClientHost().files.pickFiles({
      selection: 'single',
      filters: [
        {
          label: 'Crystal recovery',
          extensions: ['crystal-recovery', 'crystal-pending-recovery'],
        },
      ],
    });
    if (picked.status !== 'selected') return;
    try {
      const file = await picked.files[0].toFile();
      if (file.size > 512 * 1024 * 1024)
        throw Error('This recovery file exceeds the supported size');
      setSelection({
        name: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
    } catch (cause) {
      setError(String(cause));
    }
  };
  const restore = async () => {
    if (!selection || busy) return;
    setBusy(true);
    const bytes = selection.bytes;
    let missingOverrideImages: readonly string[];
    try {
      const lease = await getClientHost().localLibrary!.open(
        origin.accountId,
        origin.libraryId,
      );
      try {
        const inspection = await inspectLocalRecovery({
          bytes,
          target: lease,
          catalog: scope.catalog,
        });
        missingOverrideImages = inspection.missingOverrideImages;
      } finally {
        await lease.close();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
      return;
    }
    flushSync(() => transitions.beginLocalChange());
    try {
      await transitions.drain();
    } catch (cause) {
      transitions.report(cause);
      transitions.afterChange();
      return;
    }
    let handle: LocalLibraryHandle | undefined,
      catalog:
        | Awaited<ReturnType<typeof createLocalWorkspaceCatalog>>
        | undefined,
      restored: readonly WorkspaceRef[] | undefined;
    const operation = async () => {
      handle ??= await getClientHost().localLibrary!.open(
        origin.accountId,
        origin.libraryId,
      );
      catalog ??= await createLocalWorkspaceCatalog({
        storage: handle.storage,
        values: handle.values,
        origin,
        seedWorkspace: false,
      });
      restored ??= await importLocalRecovery({
        bytes,
        target: handle,
        catalog,
      });
      await catalog.destroy();
      await handle.close();
      navigation.navigate(
        restored.length === 1
          ? {
              screen: 'editor',
              workspaceId: restored[0]!.workspaceId,
              libraryId: origin.libraryId,
            }
          : { screen: 'dashboard', libraryId: origin.libraryId },
      );
      reportMissingRecoveryImages(missingOverrideImages);
    };
    transitions.retain(operation);
    try {
      await transitions.drain();
    } catch (cause) {
      transitions.report(cause);
    } finally {
      transitions.afterChange();
    }
  };
  return (
    <>
      <button
        type='button'
        className='px-2 py-2 text-left text-label text-foreground-muted'
        onClick={() => void pick()}
      >
        Import recovery copy
      </button>
      {error ? <p role='alert'>{error}</p> : null}
      {selection ? (
        <Dialog
          open
          onClose={() => setSelection(undefined)}
          ariaLabel='Import recovery copy'
          className='max-w-lg p-6'
        >
          <h2 className='text-title'>Import recovery copy</h2>
          <p className='my-3'>{selection.name}</p>
          {error ? <p role='alert'>{error}</p> : null}
          <p className='mb-4'>
            A complete file opens as a separate recovered copy. A pending
            changes archive can only be applied to its original account and
            library. Existing files are kept.
          </p>
          <div className='flex gap-2'>
            <Button disabled={busy} onClick={() => void restore()}>
              Import selected recovery copy
            </Button>
            <Button disabled={busy} onClick={() => setSelection(undefined)}>
              Cancel
            </Button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
