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
  scope = 'library',
  retry,
}: {
  origin: Extract<WorkspaceOrigin, { kind: 'local' }>;
  scope?: 'library' | 'file';
  retry: () => void;
}) {
  const recovery =
    scope === 'library' ? getClientHost().localLibrary?.recovery : undefined;
  const [showRecovery, setShowRecovery] = useState(false);
  const [attempts] = useState(() => new Map<string, string>());
  const transitions = useOptionalAuthTransitions();
  const navigation = useOptionalNavigation();
  if (!recovery || !showRecovery) {
    const canGoBack =
      navigation &&
      (navigation.route.screen !== 'dashboard' ||
        navigation.route.libraryId !== undefined);
    const openOptions = () => setShowRecovery(true);
    return (
      <RecoveryScreen>
        <StatusMessage
          title={scope === 'file' ? "This file couldn't be opened" : TITLE}
          description={
            scope === 'file'
              ? 'Try opening the file again.'
              : 'Your original files have been kept as they were.'
          }
          detail={
            canGoBack && recovery ? (
              <button
                type='button'
                className='cursor-pointer underline underline-offset-2 hover:text-foreground'
                onClick={openOptions}
              >
                Recovery options
              </button>
            ) : undefined
          }
          actions={
            <>
              {canGoBack ? (
                <Button
                  onClick={() =>
                    navigation.navigate(
                      scope === 'file'
                        ? { screen: 'dashboard', libraryId: origin.libraryId }
                        : { screen: 'dashboard' },
                    )
                  }
                >
                  Go back
                </Button>
              ) : recovery ? (
                <Button onClick={openOptions}>Recovery options</Button>
              ) : null}
              <Button variant='primary' onClick={retry}>
                Try again
              </Button>
            </>
          }
        />
      </RecoveryScreen>
    );
  }
  return (
    <LocalLibraryRecoveryView
      origin={origin}
      recovery={recovery}
      onBack={() => setShowRecovery(false)}
      restore={async (copyId) => {
        const attemptId = attempts.get(copyId) ?? crypto.randomUUID();
        attempts.set(copyId, attemptId);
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
  onBack,
  restore,
}: {
  origin: Extract<WorkspaceOrigin, { kind: 'local' }>;
  recovery: NonNullable<LocalLibraryHost['recovery']>;
  onBack: () => void;
  restore: (copyId: string) => Promise<void>;
}) {
  const [selected, setSelected] = useState<string>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const copies = useLocalRecoveryCopies(origin, recovery);
  const available = copies.data ?? [];
  const openSelected = () => {
    if (!selected || busy) return;
    setBusy(true);
    setError(false);
    void restore(selected)
      .catch(() => setError(true))
      .finally(() => setBusy(false));
  };
  return (
    <RecoveryScreen>
      <StatusMessage
        title='Recovery options'
        description={
          available.length > 0
            ? 'Your original files have been kept as they were. Open a verified recovery copy as a separate library.'
            : copies.isPending || copies.isError
              ? 'Your original files have been kept as they were.'
              : 'Your original files have been kept as they were. No verified recovery copies are available.'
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
            <Button disabled={busy} onClick={onBack}>
              Go back
            </Button>
            {available.length > 0 ? (
              <Button
                variant='primary'
                disabled={busy || !selected}
                onClick={openSelected}
              >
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
