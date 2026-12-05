import { useRef, useState } from 'react';
import { observeProduct } from '@/features/product-analytics/core/observe';
import { useMutation } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceLocation } from '@repo/workspace';
import { useNavigation } from '@/navigation/RouterProvider';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import type { ResourceOrigin } from '../resourceLinkContext';
import {
  CommittedWorkspaceError,
  type CommittedWorkspace,
  type RegisterImportedWorkspaceOptions,
} from '../application/registerImportedWorkspace';

type Capture = Pick<
  RegisterImportedWorkspaceOptions,
  'catalog' | 'location' | 'hosted' | 'assertCurrent'
> & { beforeRegister?: () => void | Promise<void> };
class ImportPausedError extends Error {
  constructor() {
    super('Import is paused while access is checked.');
    this.name = 'ImportPausedError';
  }
}
interface Result {
  workspaceId: string;
  warnings: readonly unknown[];
  dispose(): void;
  committed?: CommittedWorkspace;
  /** The content lands later in an import job, which counts the success. */
  filledByJob?: boolean;
}

/** One original gesture owns capture, creation, held completion and receipt recovery. */
export function useWorkspaceImport<Input, Imported extends Result>({
  location,
  origin,
  onImported,
  disabled,
  importer,
  onError,
}: {
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  onImported(id: string): void;
  disabled: boolean;
  importer(input: Input, options: Capture): Promise<Imported>;
  onError?(error: unknown): void;
}) {
  const context = useWorkspaceCatalog();
  const { captureNavigation } = useNavigation();
  const identity = (value: {
    location: WorkspaceLocation;
    origin?: ResourceOrigin;
  }) =>
    JSON.stringify([
      value.location.kind === 'project'
        ? ['project', value.location.teamId, value.location.projectId]
        : ['draft', value.location.userId],
      value.origin
        ? [
            value.origin.endpoint,
            value.origin.accountId,
            value.origin.sessionId,
            value.origin.resource.kind,
            value.origin.resource.id,
            value.origin.linkId ?? null,
          ]
        : null,
    ]);
  const owner = useRef({ context, location, origin, disabled });
  const alive = useRef(true);
  const generation = useRef(0);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Imported | null>(null);
  const [incomplete, setIncomplete] = useState<CommittedWorkspaceError | null>(
    null,
  );
  const [error, setError] = useState<unknown>(null);
  const incompleteRef = useRef<CommittedWorkspaceError | null>(null);
  type Attempt = {
    token: number;
    original: typeof owner.current;
    options: Capture;
    assertOwned(): void;
    navigate: ReturnType<typeof captureNavigation> | null;
    onImported: typeof onImported;
    onError: typeof onError;
    importer: typeof importer;
    retry: typeof context.mutationOptions.retry;
  };
  const active = useRef<Attempt | null>(null);
  const held = useRef<{ result: Imported; attempt: Attempt } | null>(null);
  const detach = useRef<(() => void) | null>(null);
  const owns = (attempt: Attempt) => {
    if (
      !alive.current ||
      attempt.token !== generation.current ||
      attempt.original.context.catalog !== owner.current.context.catalog ||
      attempt.original.context.hosted?.scope !==
        owner.current.context.hosted?.scope ||
      identity(attempt.original) !== identity(owner.current)
    )
      return false;
    try {
      attempt.original.context.hosted?.scope.assertActive();
      return true;
    } catch {
      return false;
    }
  };
  const releaseHeld = () => {
    const previous = held.current;
    held.current = null;
    previous?.result.dispose();
  };
  const end = () => {
    detach.current?.();
    detach.current = null;
    active.current = null;
    working.current = false;
  };
  const retire = () => {
    ++generation.current;
    releaseHeld();
    end();
    incompleteRef.current = null;
    if (alive.current) {
      setBusy(false);
      setPending(null);
      setIncomplete(null);
      setError(null);
    }
  };
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ++generation.current;
      releaseHeld();
      end();
    };
  });
  const failed = (attempt: Attempt, failure: unknown) => {
    if (!owns(attempt)) return;
    working.current = false;
    setBusy(false);
    if (failure instanceof CommittedWorkspaceError) {
      incompleteRef.current = failure;
      setIncomplete(failure);
    } else {
      setError(failure);
      attempt.onError?.(failure);
    }
  };
  const mutation = useMutation({
    ...context.mutationOptions,
    mutationFn: ({ attempt, input }: { attempt: Attempt; input: Input }) => {
      attempt.assertOwned();
      if (owner.current.disabled) throw new ImportPausedError();
      return attempt.importer(input, {
        ...attempt.options,
        assertCurrent: attempt.assertOwned,
      });
    },
    retry: (count, failure) =>
      !(failure instanceof CommittedWorkspaceError) &&
      !(failure instanceof ImportPausedError) &&
      (active.current?.retry === true ||
        (typeof active.current?.retry === 'number' &&
          count < active.current.retry)),
  });
  const accept = () => {
    const completion = held.current;
    if (!completion || owner.current.disabled) return;
    const { result, attempt } = completion;
    if (!owns(attempt)) {
      releaseHeld();
      setPending(null);
      return;
    }
    try {
      attempt.assertOwned();
      // Transfer ownership before navigation can synchronously unmount this action.
      held.current = null;
      setPending(null);
      if (attempt.options.hosted)
        attempt.navigate?.({
          screen: 'editor',
          workspaceId: result.workspaceId,
          ...(attempt.options.hosted.origin?.linkId
            ? { linkId: attempt.options.hosted.origin.linkId }
            : {}),
        });
      else attempt.onImported(result.workspaceId);
      // A blocked acceptance never touches the warm handoff.
      detach.current?.();
      detach.current = null;
    } catch (failure) {
      result.dispose();
      setPending(null);
      failed(
        attempt,
        result.committed
          ? new CommittedWorkspaceError(
              { ...result.committed, phase: 'completion' },
              failure,
            )
          : failure,
      );
    }
  };
  const begin = (): Attempt | null => {
    if (
      !alive.current ||
      working.current ||
      owner.current.disabled ||
      incompleteRef.current
    )
      return null;
    const original = Object.freeze({ ...owner.current });
    const token = ++generation.current;
    releaseHeld();
    detach.current?.();
    detach.current = null;
    setPending(null);
    setError(null);
    mutation.reset();
    try {
      original.context.hosted?.scope.assertActive();
      const options: Capture = {
        catalog: original.context.catalog,
        location: Object.freeze({ ...original.location }),
        ...(original.context.hosted?.version === 2
          ? {
              hosted: {
                runtime: original.context.hosted,
                origin:
                  original.origin ??
                  (original.location.kind === 'project'
                    ? original.context.hosted.links.capture({
                        kind: 'project',
                        id: original.location.projectId,
                      })
                    : undefined),
              },
            }
          : {}),
      };
      options.beforeRegister = () => {
        attempt.assertOwned();
        if (owner.current.disabled) throw new ImportPausedError();
      };
      const attempt: Attempt = {
        token,
        original,
        options,
        navigate: options.hosted ? captureNavigation() : null,
        onImported,
        onError,
        importer,
        retry: original.context.mutationOptions.retry,
        assertOwned: () => {
          if (!owns(attempt)) throw new Error('Import attempt ended.');
        },
      };
      if (options.hosted) Object.freeze(options.hosted);
      Object.freeze(options);
      Object.freeze(attempt);
      active.current = attempt;
      working.current = true;
      setBusy(true);
      const signal = original.context.hosted?.scope.signal;
      if (signal) {
        const abort = () => {
          if (attempt.token === generation.current) retire();
        };
        signal.addEventListener('abort', abort, { once: true });
        detach.current = () => signal.removeEventListener('abort', abort);
      }
      return attempt;
    } catch (failure) {
      setError(failure);
      onError?.(failure);
      return null;
    }
  };
  const run = async (attempt: Attempt, input: Input) => {
    try {
      attempt.assertOwned();
      if (owner.current.disabled) throw new ImportPausedError();
      const result = await mutation.mutateAsync({ attempt, input });
      if (!result.filledByJob)
        observeProduct({ type: 'output', kind: 'import', status: 'succeeded' });
      if (!owns(attempt)) {
        result.dispose();
        return;
      }
      held.current = { result, attempt };
      // An in-flight success belongs to its original owner even while a refetch blocks new work.
      if (result.warnings.length || owner.current.disabled) setPending(result);
      else accept();
    } catch (failure) {
      if (!owns(attempt))
        observeProduct({ type: 'output', kind: 'import', status: 'cancelled' });
      else if (!(failure instanceof ImportPausedError))
        observeProduct({ type: 'output', kind: 'import', status: 'failed' });
      failed(attempt, failure);
    } finally {
      if (alive.current && attempt.token === generation.current) {
        working.current = false;
        setBusy(false);
      }
    }
  };
  const discardPending = () => {
    ++generation.current;
    releaseHeld();
    end();
    setPending(null);
    setBusy(false);
    setError(null);
    mutation.reset();
    // Closing/dismissing does not authorize a new create after a committed failure.
  };
  const another = () => {
    discardPending();
    incompleteRef.current = null;
    setIncomplete(null);
  };
  const triggerRef = (node: HTMLButtonElement | null) => {
    if (!node) return;
    const next = { context, location, origin, disabled };
    if (
      owner.current.context.catalog !== context.catalog ||
      owner.current.context.hosted?.scope !== context.hosted?.scope ||
      identity(owner.current) !== identity(next)
    )
      retire();
    owner.current = next;
  };
  return {
    begin,
    run,
    failed,
    pending,
    incomplete,
    error,
    busy,
    isPending: mutation.isPending,
    accept,
    discardPending,
    another,
    triggerRef,
  };
}
