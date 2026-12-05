/**
 * When an imported file is deleted, so its job can end. The file is looked up
 * only on a change that may concern it, at most one lookup at a time: a local
 * catalog on any change, a hosted file through its own origin (the link it
 * was created through) on an event about it, its project or a resync.
 */
import type {
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceLocation,
} from '@repo/workspace';
import {
  createHostedCatalogApi,
  type CommittedWorkspace,
} from '@/features/workspace-catalog';
import type { ImportJobOwner } from './importJobs';

type RemovalWatch = NonNullable<ImportJobOwner['watchRemoval']>;

/** Gone: not found, or in the trash. Unknown answers (offline, no access) keep the job. */
type Lookup = () => Promise<boolean>;

export function watchFileRemoval({
  workspaceId,
  catalog,
  location,
  committed,
}: {
  readonly workspaceId: string;
  readonly catalog: Pick<WorkspaceCatalog, 'getWorkspace' | 'subscribe'>;
  readonly location: WorkspaceLocation;
  /** A hosted file: its runtime and its own origin. */
  readonly committed?: CommittedWorkspace;
}): RemovalWatch {
  if (!committed)
    return watch(
      (check) => catalog.subscribe(check),
      async () => {
        const workspace = await catalog.getWorkspace(
          workspaceId as WorkspaceId,
        );
        return !workspace || workspace.trashedAt !== null;
      },
    );
  const { runtime, origin } = committed;
  const events = runtime.subscribeEvents;
  return watch(
    (check) =>
      events
        ? events((event) => {
            if (
              event !== null &&
              (event.kind === 'resync-required' ||
                (event.resource.kind === 'workspace' &&
                  event.resource.id === workspaceId) ||
                (location.kind === 'project' &&
                  event.resource.kind === 'project' &&
                  event.resource.id === location.projectId))
            )
              check();
          })
        : catalog.subscribe(check),
    async () => {
      try {
        const workspace = await createHostedCatalogApi(
          runtime.scope,
          origin,
        ).catalog.workspaces.get(
          { workspaceId },
          { signal: runtime.scope.signal },
        );
        return workspace.trashedAt !== null;
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          'status' in error &&
          error.status === 404
        )
          return true;
        throw error;
      }
    },
  );
}

function watch(
  subscribe: (check: () => void) => () => void,
  gone: Lookup,
): RemovalWatch {
  return (removed) => {
    let stopped = false;
    let looking = false;
    let again = false;
    const check = () => {
      if (stopped) return;
      if (looking) {
        again = true;
        return;
      }
      looking = true;
      gone()
        .catch(() => false)
        .then((answer) => {
          looking = false;
          if (stopped) return;
          if (answer) removed();
          else if (again) {
            again = false;
            check();
          }
        });
    };
    const unsubscribe = subscribe(check);
    return () => {
      stopped = true;
      unsubscribe();
    };
  };
}
