import { useState, useSyncExternalStore } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { AlertCircle } from '@repo/ui-kit/icons';
import {
  getLocalWorkspaceCatalogBinding,
  type WorkspaceDoc,
  type WorkspaceRef,
} from '@repo/workspace';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import { createLocalDocumentRecovery } from './localDocumentRecovery';
import { reportMissingRecoveryImages } from './reportMissingRecoveryImages';
import { saveLocalRecovery } from './saveLocalRecovery';

export function localFailureMessage(error: Error): string {
  let cause: unknown = error;
  const seen = new Set<unknown>();
  while (typeof cause === 'object' && cause !== null && !seen.has(cause)) {
    seen.add(cause);
    const code = 'code' in cause ? cause.code : undefined;
    const message = cause instanceof Error ? cause.message : '';
    if (code === 'DISK_FULL' || message === 'DISK_FULL')
      return 'Your disk is full.';
    if (code === 'LOCAL_RESOURCE_UNAVAILABLE') return message;
    if (code === 'PERMISSION_DENIED' || message === 'PERMISSION_DENIED')
      return 'Crystal cannot write to this local library.';
    if ('cause' in cause) cause = cause.cause;
    else break;
  }
  return 'Crystal could not finish writing this local file.';
}
export function LocalLibraryFailureView({
  error,
  retry,
  recover,
}: {
  error: Error;
  retry: () => Promise<void>;
  recover: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [actionError, setActionError] = useState<string>();
  const action = async (run: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setActionError(undefined);
    try {
      await run();
    } catch {
      setActionError(
        'Storage is still unavailable. Keep Crystal open and choose another location for a recovery copy.',
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <aside
      role='alert'
      className='fixed inset-x-4 bottom-4 z-[200] mx-auto flex max-w-xl items-start gap-3 rounded-[16px] bg-app-surface p-4 [box-shadow:var(--app-raised-shadow)]'
    >
      {/* The status message's own mark, so this reads as the same family. */}
      <span
        aria-hidden='true'
        className='flex size-8 shrink-0 items-center justify-center rounded-full bg-app-control'
      >
        <AlertCircle
          size={16}
          strokeWidth={1.5}
          className='text-[var(--danger)]'
        />
      </span>
      <div className='min-w-0 flex-1'>
        <p className='text-[14px] font-semibold leading-5 text-foreground'>
          {localFailureMessage(error)}
        </p>
        <p className='mt-1 text-[13px] leading-5 text-foreground-muted'>
          Editing is paused. Your pending changes are kept in this window. Keep
          Crystal open until storage recovers or you export a recovery copy.
        </p>
        {actionError ? (
          <p className='mt-2 text-[12px] leading-4 text-foreground-subtle'>
            {actionError}
          </p>
        ) : null}
        <div className='mt-3 flex flex-wrap gap-2'>
          <Button
            variant='primary'
            disabled={busy}
            onClick={() => void action(retry)}
          >
            Retry storage
          </Button>
          <Button disabled={busy} onClick={() => void action(recover)}>
            Export recovery copy
          </Button>
        </div>
      </div>
    </aside>
  );
}
export function LocalLibraryFailure({
  doc,
  reference,
}: {
  doc: WorkspaceDoc;
  reference: WorkspaceRef;
}) {
  const error = useSyncExternalStore(
    (listener) => doc.subscribePersistence(listener),
    () => doc.getPersistenceSnapshot().error,
  );
  const catalog = useOptionalWorkspaceCatalog();
  const catalogBinding = catalog
    ? getLocalWorkspaceCatalogBinding(catalog.catalog)
    : undefined;
  const catalogError = useSyncExternalStore(
    catalogBinding?.subscribe ?? (() => () => {}),
    () => catalogBinding?.getSnapshot().error ?? null,
  );
  if (!error || catalogError) return null;
  return (
    <LocalLibraryFailureView
      error={error}
      retry={() => doc.flushPersistence()}
      recover={async () => {
        const file = await createLocalDocumentRecovery(doc, reference);
        reportMissingRecoveryImages(
          await saveLocalRecovery(
            file,
            'Recovered file.crystal-recovery',
            'application/x-crystal-recovery',
          ),
        );
      }}
    />
  );
}
