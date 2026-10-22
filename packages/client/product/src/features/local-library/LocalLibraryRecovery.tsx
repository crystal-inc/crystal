import { useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocalRecoveryCopies } from './queries/useLocalRecoveryCopies';
import { Button } from '@repo/ui-kit/buttons/Button';
import type { WorkspaceOrigin } from '@repo/workspace';
import type { LocalLibraryHost } from '@/platform';
import { getClientHost } from '@/platform';
import { useOptionalAuthTransitions } from '@/features/auth/core/authServices';
import { useOptionalNavigation } from '@/navigation/RouterProvider';
import { LocalLibraryLocation } from './LocalLibraryLocation';
export function LocalLibraryRecovery({
  origin,
  retry,
}: {
  origin: Extract<WorkspaceOrigin, { kind: 'local' }>;
  retry: () => void;
}) {
  const recovery = getClientHost().localLibrary?.recovery;
  const transitions = useOptionalAuthTransitions();
  const navigation = useOptionalNavigation();
  if (!recovery)
    return (
      <main>
        <p role='alert'>
          This local library could not be opened. Your original files have been
          kept.
        </p>
        <Button onClick={retry}>Retry file</Button>
      </main>
    );
  return (
    <LocalLibraryRecoveryView
      origin={origin}
      recovery={recovery}
      retry={retry}
      restore={async (copyId, attemptId) => {
        if (transitions) flushSync(() => transitions.beginLocalChange());
        try {
          await transitions?.drain();
          const restored = await recovery.restoreCopy(
            origin.accountId,
            origin.libraryId,
            copyId,
            attemptId,
          );
          const libraryId = restored.libraryId;
          await restored.close();
          navigation?.navigate({ screen: 'dashboard', libraryId });
        } catch (error) {
          transitions?.report(error);
          throw error;
        } finally {
          transitions?.afterChange();
        }
      }}
    />
  );
}
export function LocalLibraryRecoveryView({
  origin,
  recovery,
  retry,
  restore,
}: {
  origin: Extract<WorkspaceOrigin, { kind: 'local' }>;
  recovery: NonNullable<LocalLibraryHost['recovery']>;
  retry: () => void;
  restore: (copyId: string, attemptId: string) => Promise<void>;
}) {
  const [selected, setSelected] = useState<string>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const [attempts] = useState(() => new Map<string, string>());
  const copies = useLocalRecoveryCopies(origin, recovery);
  return (
    <main className='mx-auto flex max-w-xl flex-col gap-4 p-6'>
      <h1 className='text-title'>This local library could not be opened</h1>
      <p>
        Your original files have been kept. You can retry or open a verified
        recovery copy as a separate library.
      </p>
      {copies.isError ? (
        <p role='alert'>
          Recovery copies could not be read. Retry after checking your disk.
        </p>
      ) : null}
      {copies.data?.length === 0 ? (
        <p>No verified recovery copies are available.</p>
      ) : null}
      <fieldset disabled={busy}>
        <legend>Available recovery copies</legend>
        {copies.data?.map((copy) => (
          <label className='block py-2' key={copy.copyId}>
            <input
              type='radio'
              name='recovery-copy'
              checked={selected === copy.copyId}
              onChange={() => setSelected(copy.copyId)}
            />
            {new Date(copy.createdAtMs).toLocaleString()}
          </label>
        ))}
      </fieldset>
      {error ? (
        <p role='alert'>
          The copy could not be opened. The original library has been kept.
        </p>
      ) : null}
      <Button disabled={busy} onClick={retry}>
        Retry file
      </Button>
      <Button
        disabled={busy || !selected}
        onClick={() => {
          if (!selected || busy) return;
          const attempt = attempts.get(selected) ?? crypto.randomUUID();
          attempts.set(selected, attempt);
          setBusy(true);
          setError(false);
          void restore(selected, attempt)
            .catch(() => setError(true))
            .finally(() => setBusy(false));
        }}
      >
        Open selected recovery copy
      </Button>
      <LocalLibraryLocation
        reveal={() => recovery.reveal(origin.accountId, origin.libraryId)}
      />
    </main>
  );
}
