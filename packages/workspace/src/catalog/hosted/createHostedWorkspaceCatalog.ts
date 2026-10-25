import {
  createHostedCatalogEvents,
  type HostedCatalogEventListener,
  type HostedCatalogSubscribeOptions,
} from './createHostedCatalogEvents';
import type {
  ApiContractClient,
  Page,
  WorkspaceRecord,
  ProjectRecord,
  WorkspaceQuery as WireQuery,
} from '@repo/api-contracts';
import type { WorkspaceCatalog } from '../WorkspaceCatalog';
import type {
  UserId,
  Project,
  TeamSummary,
  WorkspaceLocation,
  WorkspaceId,
  ProjectId,
  TeamId,
} from '../types';
import type { WorkspacePreviewRepository } from '../../preview/types';
import type { PagePreviewReader } from '../../preview/pagePreviewTypes';

function workspace<T extends WorkspaceRecord>(value: T) {
  const location: WorkspaceLocation =
    value.location.kind === 'draft'
      ? { ...value.location, userId: value.location.userId as UserId }
      : {
          ...value.location,
          projectId: value.location.projectId as ProjectId,
          teamId: value.location.teamId as TeamId,
        };
  return {
    ...value,
    id: value.id as WorkspaceId,
    createdBy: value.createdBy as UserId,
    updatedBy: value.updatedBy as UserId,
    location,
  };
}
function project(value: ProjectRecord): Project {
  return {
    ...value,
    id: value.id as ProjectId,
    teamId: value.teamId as TeamId,
    createdBy: value.createdBy as UserId,
    updatedBy: value.updatedBy as UserId,
  };
}

/** A neutral, observable authenticated identity; the host owns credentials. */
export interface HostedCatalogSession {
  getSnapshot(): { userId: string; sessionId: string } | null;
  subscribe(listener: () => void): () => void;
}

export async function createHostedWorkspaceCatalog(input: {
  api: Pick<ApiContractClient, 'catalog' | 'teams'>;
  session: HostedCatalogSession;
  previews: WorkspacePreviewRepository;
  signal?: AbortSignal;
  /** Release only this catalog subscription when the actor feed is shared. */
  subscribeEvents?: (
    listener: HostedCatalogEventListener,
    options?: HostedCatalogSubscribeOptions,
  ) => () => void;
}): Promise<WorkspaceCatalog> {
  const identity = input.session.getSnapshot();
  if (!identity) throw new Error('Sign in before opening the hosted catalog.');
  const controller = new AbortController();
  const listeners = new Set<() => void>();
  const emit = () => {
    assertActive();
    for (const listener of listeners) listener();
  };
  // Listeners only learn that something changed, so a burst of stream events
  // needs one notification, not one each. Events delivered together are
  // processed within one task; the notification follows that task.
  let batchScheduled = false;
  const emitAfterBatch = () => {
    if (batchScheduled) return;
    batchScheduled = true;
    setTimeout(() => {
      batchScheduled = false;
      if (!retired) emit();
    }, 0);
  };
  const options = { signal: controller.signal };
  let retired = false;
  let stopStream: (() => void) | null = null;
  let startingStream = false;
  let ownedEvents: ReturnType<typeof createHostedCatalogEvents> | undefined;
  // Set from the bootstrap: everything the catalog reads afterwards is newer
  // than that position, so the feed resumes there. From 0 it replayed the
  // tenant's whole history on every open — the server walked every event,
  // and each one of this account's refetched the whole catalog again.
  let sinceSeq = 0;
  const closeStream = () => {
    const stop = stopStream;
    stopStream = null;
    stop?.();
  };
  const retire = () => {
    retired = true;
    controller.abort();
    closeStream();
    ownedEvents?.destroy();
  };
  const startStream = () => {
    if (stopStream || startingStream || retired || !listeners.size) return;
    const subscribe =
      input.subscribeEvents ??
      (ownedEvents ??= createHostedCatalogEvents({
        open: (sinceSeq, signal) =>
          input.api.catalog.events({ sinceSeq }, { signal }),
        assertActive,
        signal: controller.signal,
      })).subscribe;
    startingStream = true;
    try {
      const stop = subscribe(
        (event) => {
          if (event !== null) emitAfterBatch();
        },
        { sinceSeq },
      );
      if (retired || !listeners.size) stop();
      else stopStream = stop;
    } finally {
      startingStream = false;
    }
  };
  const assertActive = () => {
    const current = input.session.getSnapshot();
    if (
      retired ||
      input.signal?.aborted ||
      !current ||
      current.userId !== identity.userId ||
      current.sessionId !== identity.sessionId
    ) {
      retire();
      throw new Error('The hosted catalog session changed.');
    }
  };
  const unsubscribe = input.session.subscribe(() => {
    try {
      assertActive();
    } catch {
      /* Permanently retire even if A returns. */
    }
  });
  input.signal?.addEventListener('abort', retire, { once: true });
  const destroy = async () => {
    retire();
    listeners.clear();
    unsubscribe();
    input.signal?.removeEventListener('abort', retire);
  };
  const read = async <T>(run: () => Promise<T>): Promise<T> => {
    assertActive();
    const value = await run();
    assertActive();
    return value;
  };
  try {
    const bootstrap = await read(() =>
      input.api.catalog.bootstrap(undefined, { signal: controller.signal }),
    );
    if (bootstrap.userId !== identity.userId)
      throw new Error('The hosted catalog account changed.');
    // A server that predates the field replays from the start, as before.
    sinceSeq = bootstrap.eventSeq ?? 0;
    const api = input.api.catalog;
    const pages = async <T>(
      fetch: (page: {
        after: string | null;
        limit: number;
      }) => Promise<Page<T>>,
    ) => {
      const items: T[] = [];
      let after: string | null = null;
      const seen = new Set<string>();
      do {
        const page = await read(() => fetch({ after, limit: 100 }));
        items.push(...page.items);
        after = page.next;
        if (after && seen.has(after))
          throw new Error('Repeated hosted catalog cursor.');
        if (after) seen.add(after);
      } while (after);
      return items;
    };
    const mutate = async <T>(run: () => Promise<T>) => {
      const result = await read(run);
      emit();
      return result;
    };
    const location = (value: WorkspaceLocation) =>
      value.kind === 'draft'
        ? { kind: 'draft' as const }
        : { kind: 'project' as const, projectId: value.projectId };
    const team = (value: Awaited<ReturnType<typeof input.api.teams.get>>) =>
      ({ ...value, authority: 'hosted' }) as TeamSummary;
    return {
      previews: input.previews,
      pagePreviews: NO_HOSTED_PAGE_PREVIEWS,
      getLocalIdentity: () =>
        read(async () => ({ userId: identity.userId as UserId })),
      getWorkspace: (id) =>
        read(async () => {
          try {
            return workspace(
              await input.api.catalog.workspaces.get(
                { workspaceId: id },
                { signal: controller.signal },
              ),
            );
          } catch (error) {
            if (
              error &&
              typeof error === 'object' &&
              'status' in error &&
              error.status === 404
            )
              return null;
            throw error;
          }
        }),
      getCurrentTeam: () =>
        read(async () => {
          const preference = await read(() =>
            api.bootstrap(undefined, options),
          );
          return preference.selectedTeamId === null
            ? null
            : team(
                await read(() =>
                  input.api.teams.get(
                    { teamId: preference.selectedTeamId! },
                    options,
                  ),
                ),
              );
        }),
      setCurrentTeam: async (teamId) => {
        await mutate(() => api.preferences.setCurrentTeam({ teamId }, options));
      },
      listTeams: () =>
        read(async () =>
          (await input.api.teams.list(undefined, options)).map(team),
        ),
      listProjects: (teamId) =>
        read(async () =>
          (
            await pages((page) => api.projects.list({ teamId, page }, options))
          ).map(project),
        ),
      listWorkspaces: (query) => {
        const wire: WireQuery =
          query.kind === 'project'
            ? { kind: 'project', projectId: query.projectId }
            : query.kind === 'recent'
              ? { kind: 'recent', teamId: query.teamId }
              : { kind: query.kind };
        return read(async () =>
          (
            await pages((page) =>
              api.workspaces.list({ query: wire, page }, options),
            )
          ).map(workspace),
        );
      },
      createProject: (value) =>
        mutate(async () =>
          project(
            await api.projects.create(
              {
                id: value.id,
                name: value.name,
                teamId: value.teamId,
                idempotencyKey: value.id,
              },
              options,
            ),
          ),
        ),
      createWorkspace: (value) =>
        mutate(async () =>
          workspace(
            await api.workspaces.create(
              {
                id: value.id,
                name: value.name,
                location: location(value.location),
                idempotencyKey: value.id,
              },
              options,
            ),
          ),
        ),
      renameWorkspace: async (value) => {
        await mutate(() =>
          api.workspaces.rename(
            { workspaceId: value.id, name: value.name },
            options,
          ),
        );
      },
      moveWorkspace: async (value) => {
        const transfer = {
          resource: { kind: 'workspace' as const, id: value.id },
          destination: location(value.location),
        };
        const impact = await read(() =>
          api.transfers.preview(transfer, options),
        );
        await mutate(() =>
          api.transfers.commit(
            { ...transfer, expectedVersion: impact.authorizationVersion },
            options,
          ),
        );
      },
      trashWorkspace: async (id) => {
        await mutate(() =>
          api.trash.move({ resource: { kind: 'workspace', id } }, options),
        );
      },
      recordVisit: async (workspaceId, _userId, at, visitOptions) => {
        visitOptions?.signal?.throwIfAborted();
        await mutate(() =>
          api.visits.record(
            { workspaceId, at },
            {
              signal: visitOptions?.signal
                ? AbortSignal.any([controller.signal, visitOptions.signal])
                : controller.signal,
            },
          ),
        );
      },
      subscribe: (listener) => {
        assertActive();
        listeners.add(listener);
        try {
          startStream();
        } catch (error) {
          listeners.delete(listener);
          throw error;
        }
        return () => {
          listeners.delete(listener);
          if (!listeners.size) closeStream();
        };
      },
      destroy,
    };
  } catch (error) {
    await destroy();
    throw error;
  }
}

/**
 * The server does not serve page previews yet, so a hosted catalog reads none
 * and its page picker shows each page's own placeholder.
 */
const NO_HOSTED_PAGE_PREVIEWS: PagePreviewReader = {
  list: async () => [],
  readAsset: async () => null,
  subscribe: () => () => {},
};
