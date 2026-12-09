import { useLayoutEffect, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useNavigation } from '@/navigation/RouterProvider';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
import { useWorkspaceCatalog } from '../context/WorkspaceCatalogContext';
import { createHostedCatalogApi } from '../hostedCatalogApi';
import type { CommittedWorkspaceError } from '../application/registerImportedWorkspace';

const phaseLabel = {
  metadata: 'looking up file details',
  materialization: 'opening local storage',
  population: 'importing content',
  completion: 'finishing setup',
};

/** Locates the positively created child; never repeats creation or population. */
export function CommittedWorkspaceRecovery({
  error,
  anotherLabel,
  onAnother,
}: {
  error: CommittedWorkspaceError;
  anotherLabel: string;
  onAnother(): void;
}) {
  const { committed } = error;
  const { hosted } = useWorkspaceCatalog();
  const active = useSharingScopeActive(committed.runtime);
  const { captureNavigation } = useNavigation();
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const generation = useRef(0);
  const owner = useRef({ hosted, error });
  useLayoutEffect(() => {
    owner.current = { hosted, error };
  });
  const alive = useRef(true);
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current++;
    };
  });
  const owned = hosted?.scope === committed.runtime.scope && active;
  if (!owned) return null;
  const open = async () => {
    const attempt = ++generation.current;
    const current = () =>
      alive.current &&
      owner.current.hosted?.scope === committed.runtime.scope &&
      owner.current.error === error &&
      generation.current === attempt &&
      !committed.runtime.scope.signal.aborted;
    const navigate = captureNavigation();
    setOpening(true);
    setMessage(null);
    try {
      if (!current()) return;
      committed.runtime.scope.assertActive();
      const child = await createHostedCatalogApi(
        committed.runtime.scope,
        committed.origin,
      ).catalog.workspaces.get(
        { workspaceId: committed.origin.resource.id },
        { signal: committed.runtime.scope.signal },
      );
      if (!current()) return;
      committed.runtime.scope.assertActive();
      if (
        child.id !== committed.origin.resource.id ||
        !child.capabilities.canView
      )
        throw new Error('The created file is not currently accessible.');
      navigate({
        screen: 'editor',
        workspaceId: child.id,
        ...(committed.origin.linkId ? { linkId: committed.origin.linkId } : {}),
      });
    } catch {
      if (current())
        setMessage(
          'The created file is not currently accessible. You can try opening it again when access is available.',
        );
    } finally {
      if (current()) setOpening(false);
    }
  };
  return (
    <div
      // An import's outcome: keeps a closed import menu showing it.
      data-import-outcome
      role='status'
      className='flex flex-col gap-2 rounded-md border p-3 text-sm'
    >
      <p>File created, but setup did not finish.</p>
      <p>
        Created file ID: <code>{committed.origin.resource.id}</code>
      </p>
      <p>
        Stopped during {phaseLabel[committed.phase]}. The file may be empty or
        incomplete. Opening it does not repeat setup.
      </p>
      {message ? <p>{message}</p> : null}
      <Button disabled={opening} onClick={() => void open()}>
        Open created file
      </Button>
      <Button
        variant='ghost'
        onClick={() => {
          generation.current++;
          onAnother();
        }}
      >
        {anotherLabel}
      </Button>
      <p>Creating another file keeps this existing file.</p>
    </div>
  );
}
