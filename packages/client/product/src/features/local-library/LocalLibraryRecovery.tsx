import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useLocalRecoveryCopies } from './queries/useLocalRecoveryCopies';
import { Button } from '@repo/ui-kit/buttons/Button';
import type { WorkspaceOrigin } from '@repo/workspace';
import type { LocalLibraryHost } from '@/platform';
import { getClientHost } from '@/platform';
import { useOptionalAuthTransitions } from '@/features/auth/core/authServices';
import { useOptionalNavigation } from '@/navigation/RouterProvider';
import { LocalLibraryLocation } from './LocalLibraryLocation';
import { StatusMessage } from '@/shared/app-shell/layouts/StatusMessage';
import { StatusScreenFrame } from '@/shared/app-shell/layouts/StatusScreenFrame';

const TITLE = "This local library couldn't be opened";

/** The product's status screen; nowhere to go back to, since the library is what failed to open. */
function RecoveryScreen({ children }: { children: ReactNode }) {
  return (
    <StatusScreenFrame>
      <div className='absolute inset-0 flex items-center justify-center px-6'>
        {children}
      </div>
    </StatusScreenFrame>
  );
}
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
      <RecoveryScreen>
        <StatusMessage
          title={TITLE}
          description='Your original files have been kept as they were.'
          actions={
            <Button variant='primary' onClick={retry}>
              Try again
            </Button>
          }
        />
      </RecoveryScreen>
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
  const available = copies.data ?? [];
  const openSelected = () => {
    if (!selected || busy) return;
    const attempt = attempts.get(selected) ?? crypto.randomUUID();
    attempts.set(selected, attempt);
    setBusy(true);
    setError(false);
    void restore(selected, attempt)
      .catch(() => setError(true))
      .finally(() => setBusy(false));
  };
  return (
    <RecoveryScreen>
      <StatusMessage
        title={TITLE}
        description={
          available.length > 0
            ? 'Your original files have been kept as they were. Try again, or open a verified recovery copy as a separate library.'
            : 'Your original files have been kept as they were. Try again, and if this keeps happening, restart Crystal.'
        }
        detail={
          copies.isError
            ? 'Recovery copies could not be read. Check your disk, then try again.'
            : error
              ? 'The copy could not be opened. The original library has been kept.'
              : undefined
        }
        actions={
          <>
            <Button variant='primary' disabled={busy} onClick={retry}>
              Try again
            </Button>
            {available.length > 0 ? (
              <Button disabled={busy || !selected} onClick={openSelected}>
                Open selected recovery copy
              </Button>
            ) : null}
            <LocalLibraryLocation
              reveal={() => recovery.reveal(origin.accountId, origin.libraryId)}
            />
          </>
        }
      >
        {available.length > 0 ? (
          <fieldset
            disabled={busy}
            className='flex flex-col gap-1 rounded-[12px] bg-app-control p-1 text-left'
          >
            <legend className='sr-only'>Verified recovery copies</legend>
            {available.map((copy) => (
              <label
                key={copy.copyId}
                className='flex h-9 cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 text-[13px] text-foreground transition-colors hover:bg-app-surface has-checked:bg-app-surface'
              >
                <input
                  type='radio'
                  name='recovery-copy'
                  className='accent-foreground'
                  checked={selected === copy.copyId}
                  onChange={() => setSelected(copy.copyId)}
                />
                Copy from {new Date(copy.createdAtMs).toLocaleString()}
              </label>
            ))}
          </fieldset>
        ) : null}
      </StatusMessage>
    </RecoveryScreen>
  );
}
