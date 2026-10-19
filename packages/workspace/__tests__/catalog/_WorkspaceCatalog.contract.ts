import { describe, expect, it, vi } from 'vitest';
import type {
  ProjectId,
  TeamId,
  UserId,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceSummary,
} from '../../src/catalog';

export interface WorkspaceCatalogContractHarness {
  /** Reopens the same durable catalog state on every call. */
  open(): Promise<WorkspaceCatalog>;
  /** Optional adapter-specific cleanup for the isolated contract scope. */
  cleanup?(): Promise<void>;
}

export type WorkspaceCatalogContractHarnessFactory = (
  scope: string,
) => WorkspaceCatalogContractHarness | Promise<WorkspaceCatalogContractHarness>;

interface WorkspaceCatalogContractSession {
  open(): Promise<WorkspaceCatalog>;
  close(catalog: WorkspaceCatalog): Promise<void>;
}

const userId = (value: string) => value as UserId;
const teamId = (value: string) => value as TeamId;
const projectId = (value: string) => value as ProjectId;
const workspaceId = (value: string) => value as WorkspaceId;


/**
 * Every workspace lives in a project, so a placement needs one. A case gets its
 * OWN project rather than the bootstrap-seeded one, whose listing already holds
 * the seeded workspace and would report it beside the case's own.
 */
async function ownProject(
  catalog: WorkspaceCatalog,
  teamId: TeamId,
  actorId: UserId,
  key: string,
): Promise<ProjectId> {
  const project = await catalog.createProject({
    id: `${key}-project` as ProjectId,
    teamId,
    name: key,
    actorId,
    at: 0,
  });
  return project.id;
}

async function withHarness(
  factory: WorkspaceCatalogContractHarnessFactory,
  scope: string,
  run: (session: WorkspaceCatalogContractSession) => Promise<void>,
): Promise<void> {
  const harness = await factory(scope);
  const openCatalogs = new Set<WorkspaceCatalog>();
  const session: WorkspaceCatalogContractSession = {
    async open() {
      const catalog = await harness.open();
      openCatalogs.add(catalog);
      return catalog;
    },
    async close(catalog) {
      await catalog.destroy();
      openCatalogs.delete(catalog);
    },
  };
  let runError: unknown;
  try {
    await run(session);
  } catch (error) {
    runError = error;
  }

  const destroyResults = await Promise.allSettled(
    [...openCatalogs].map((catalog) => catalog.destroy()),
  );
  let cleanupError: unknown;
  try {
    await harness.cleanup?.();
  } catch (error) {
    cleanupError = error;
  }

  const errors = destroyResults
    .filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    )
    .map((result) => result.reason);
  if (runError !== undefined) errors.unshift(runError);
  if (cleanupError !== undefined) errors.push(cleanupError);
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(
      errors,
      'WorkspaceCatalog contract or cleanup failed',
    );
  }
}

/**
 * Registers the observable WorkspaceCatalog contract against a real adapter.
 * This module is intentionally not a `*.test.ts`; Task 5 invokes the suite
 * with a durable local-adapter harness, and future remote adapters can reuse it.
 */
export function defineWorkspaceCatalogContract(
  factory: WorkspaceCatalogContractHarnessFactory,
): void {
  describe('WorkspaceCatalog adapter contract', () => {
    it('persists one local identity and the stored Default Team across reopen', async () => {
      await withHarness(factory, 'identity', async ({ open, close }) => {
        const first = await open();
        const identity = await first.getLocalIdentity();
        const team = await first.getCurrentTeam();
        if (!team) throw new Error('Fixture requires a bootstrapped team');
        expect(team.name).toBe('Default');
        expect(team.createdBy).toBe(identity.userId);
        await close(first);

        const reopened = await open();
        await expect(reopened.getLocalIdentity()).resolves.toEqual(identity);
        await expect(reopened.getCurrentTeam()).resolves.toEqual(team);
      });
    });

    it('durably restores representative catalog state only after destroy and reopen', async () => {
      await withHarness(factory, 'durability', async ({ open, close }) => {
        const first = await open();
        const identity = await first.getLocalIdentity();
        const team = await first.getCurrentTeam();
        if (!team) throw new Error('Fixture requires a bootstrapped team');
        const editor = userId(`editor:${identity.userId}`);
        const project = await first.createProject({
          id: projectId('durable-project'),
          teamId: team.id,
          name: 'Durable project',
          actorId: identity.userId,
          at: 10,
        });
        const home = await ownProject(
          first,
          team.id,
          identity.userId,
          'durable-home',
        );
        const moved = await first.createWorkspace({
          id: workspaceId('durable-moved'),
          name: 'Before rename',
          location: {
            kind: 'project',
            teamId: team.id,
            projectId: home,
          },
          actorId: identity.userId,
          at: 11,
        });
        const recentWorkspace = await first.createWorkspace({
          id: workspaceId('durable-recent'),
          name: 'Recent workspace',
          location: {
            kind: 'project',
            teamId: team.id,
            projectId: home,
          },
          actorId: identity.userId,
          at: 12,
        });
        const trashed = await first.createWorkspace({
          id: workspaceId('durable-trashed'),
          name: 'Trashed',
          location: {
            kind: 'project',
            teamId: team.id,
            projectId: project.id,
          },
          actorId: identity.userId,
          at: 13,
        });

        await first.renameWorkspace({
          id: moved.id,
          name: 'After rename',
          actorId: editor,
          at: 20,
        });
        await first.moveWorkspace({
          id: moved.id,
          location: {
            kind: 'project',
            teamId: team.id,
            projectId: project.id,
          },
          actorId: editor,
          at: 21,
        });
        await first.recordVisit(moved.id, identity.userId, 40);
        await first.recordVisit(moved.id, identity.userId, 30);
        await first.recordVisit(recentWorkspace.id, identity.userId, 35);
        await first.recordVisit(trashed.id, identity.userId, 50);
        await first.trashWorkspace(trashed.id, editor, 51);
        await close(first);

        const reopened = await open();
        await expect(reopened.getLocalIdentity()).resolves.toEqual(identity);
        await expect(reopened.getCurrentTeam()).resolves.toEqual(team);
        await expect(reopened.listProjects(team.id)).resolves.toContainEqual(
          project,
        );

        const projectWorkspaces = await reopened.listWorkspaces({
          kind: 'project',
          teamId: team.id,
          projectId: project.id,
        });
        expect(projectWorkspaces).toContainEqual(
          expect.objectContaining({
            id: moved.id,
            name: 'After rename',
            location: {
              kind: 'project',
              teamId: team.id,
              projectId: project.id,
            },
            updatedBy: editor,
            updatedAt: 21,
          }),
        );
        expect(
          projectWorkspaces.map((workspace) => workspace.id),
        ).not.toContain(trashed.id);

        await expect(
          reopened.listWorkspaces({
            kind: 'project',
            teamId: team.id,
            projectId: home,
          }),
        ).resolves.toContainEqual(
          expect.objectContaining({ id: recentWorkspace.id }),
        );
        await expect(
          reopened.listWorkspaces({
            kind: 'recent',
            teamId: team.id,
            userId: identity.userId,
          }),
        ).resolves.toEqual([
          expect.objectContaining({ id: moved.id, lastOpenedAt: 40 }),
          expect.objectContaining({
            id: recentWorkspace.id,
            lastOpenedAt: 35,
          }),
        ]);
      });
    });

    it('creates canonical Projects and lists only the requested Team', async () => {
      await withHarness(factory, 'projects', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const team = await catalog.getCurrentTeam();
        if (!team) throw new Error('Fixture requires a bootstrapped team');
        const created = await catalog.createProject({
          id: projectId('contract-project'),
          teamId: team.id,
          name: 'Design system',
          actorId: identity.userId,
          at: 100,
        });

        expect(created).toMatchObject({
          id: projectId('contract-project'),
          teamId: team.id,
          name: 'Design system',
          createdBy: identity.userId,
          updatedBy: identity.userId,
          createdAt: 100,
          updatedAt: 100,
          trashedAt: null,
        });
        await expect(catalog.listProjects(team.id)).resolves.toContainEqual(
          created,
        );
        await expect(
          catalog.listProjects(teamId('another-team')),
        ).resolves.toEqual([]);
      });
    });

    it('rejects Project placement when the Project is absent or belongs to another Team', async () => {
      await withHarness(factory, 'project-validation', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const team = await catalog.getCurrentTeam();
        if (!team) throw new Error('Fixture requires a bootstrapped team');
        const project = await catalog.createProject({
          id: projectId('valid-project'),
          teamId: team.id,
          name: 'Valid',
          actorId: identity.userId,
          at: 300,
        });
        const base = {
          id: workspaceId('invalid-placement'),
          name: 'Invalid placement',
          actorId: identity.userId,
          at: 301,
        };

        await expect(
          catalog.createWorkspace({
            ...base,
            location: {
              kind: 'project',
              teamId: team.id,
              projectId: projectId('missing-project'),
            },
          }),
        ).rejects.toThrow();
        await expect(
          catalog.createWorkspace({
            ...base,
            location: {
              kind: 'project',
              teamId: teamId('another-team'),
              projectId: project.id,
            },
          }),
        ).rejects.toThrow();

        const origin = await ownProject(
          catalog,
          team.id,
          identity.userId,
          'move-validation',
        );
        const placed = await catalog.createWorkspace({
          ...base,
          id: workspaceId('move-validation-workspace'),
          location: { kind: 'project', teamId: team.id, projectId: origin },
        });
        await expect(
          catalog.moveWorkspace({
            id: placed.id,
            location: {
              kind: 'project',
              teamId: teamId('another-team'),
              projectId: project.id,
            },
            actorId: identity.userId,
            at: 302,
          }),
        ).rejects.toThrow();
        const [unchanged] = await catalog.listWorkspaces({
          kind: 'project',
          teamId: team.id,
          projectId: origin,
        });
        expect(unchanged?.location).toEqual({
          kind: 'project',
          teamId: team.id,
          projectId: origin,
        });
      });
    });

    it('renames a Workspace and updates audit metadata without changing identity', async () => {
      await withHarness(factory, 'rename', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const team = await catalog.getCurrentTeam();
        if (!team) throw new Error('Fixture requires a bootstrapped team');
        const home = await ownProject(
          catalog,
          team.id,
          identity.userId,
          'rename',
        );
        const workspace = await catalog.createWorkspace({
          id: workspaceId('rename-workspace'),
          name: 'Before',
          location: { kind: 'project', teamId: team.id, projectId: home },
          actorId: identity.userId,
          at: 400,
        });
        const editor = userId('renaming-user');

        await catalog.renameWorkspace({
          id: workspace.id,
          name: '  After  ',
          actorId: editor,
          at: 401,
        });
        const [renamed] = await catalog.listWorkspaces({
          kind: 'project',
          teamId: team.id,
          projectId: home,
        });
        expect(renamed).toMatchObject({
          id: workspace.id,
          name: 'After',
          updatedBy: editor,
          updatedAt: 401,
        });
        await expect(
          catalog.renameWorkspace({
            id: workspace.id,
            name: '   ',
            actorId: editor,
            at: 402,
          }),
        ).rejects.toThrow();
        const [unchanged] = await catalog.listWorkspaces({
          kind: 'project',
          teamId: team.id,
          projectId: home,
        });
        expect(unchanged?.name).toBe('After');
      });
    });

    it('moves a Workspace between Projects atomically', async () => {
      await withHarness(factory, 'move', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const team = await catalog.getCurrentTeam();
        if (!team) throw new Error('Fixture requires a bootstrapped team');
        const project = await catalog.createProject({
          id: projectId('move-project'),
          teamId: team.id,
          name: 'Destination',
          actorId: identity.userId,
          at: 500,
        });
        const origin = await ownProject(
          catalog,
          team.id,
          identity.userId,
          'move-origin',
        );
        const workspace = await catalog.createWorkspace({
          id: workspaceId('move-workspace'),
          name: 'Movable',
          location: { kind: 'project', teamId: team.id, projectId: origin },
          actorId: identity.userId,
          at: 501,
        });
        const mover = userId(`mover:${identity.userId}`);

        await catalog.moveWorkspace({
          id: workspace.id,
          location: {
            kind: 'project',
            teamId: team.id,
            projectId: project.id,
          },
          actorId: mover,
          at: 502,
        });
        await expect(
          catalog.listWorkspaces({
            kind: 'project',
            teamId: team.id,
            projectId: project.id,
          }),
        ).resolves.toContainEqual(
          expect.objectContaining({
            id: workspace.id,
            location: {
              kind: 'project',
              teamId: team.id,
              projectId: project.id,
            },
            updatedBy: mover,
            updatedAt: 502,
          }),
        );
        await expect(
          catalog.listWorkspaces({
            kind: 'project',
            teamId: team.id,
            projectId: origin,
          }),
        ).resolves.toEqual([]);

        await catalog.moveWorkspace({
          id: workspace.id,
          location: { kind: 'project', teamId: team.id, projectId: origin },
          actorId: identity.userId,
          at: 503,
        });
        const [movedBack] = await catalog.listWorkspaces({
          kind: 'project',
          teamId: team.id,
          projectId: origin,
        });
        expect(movedBack).toMatchObject({
          location: { kind: 'project', teamId: team.id, projectId: origin },
          updatedBy: identity.userId,
          updatedAt: 503,
        });
      });
    });

    it('excludes trashed Workspaces from every normal collection', async () => {
      await withHarness(factory, 'trash', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const team = await catalog.getCurrentTeam();
        if (!team) throw new Error('Fixture requires a bootstrapped team');
        const trashProject = await ownProject(
          catalog,
          team.id,
          identity.userId,
          'trash-home',
        );
        const workspace = await catalog.createWorkspace({
          id: workspaceId('trash-workspace'),
          name: 'Trash me',
          location: {
            kind: 'project',
            teamId: team.id,
            projectId: trashProject,
          },
          actorId: identity.userId,
          at: 600,
        });
        await catalog.recordVisit(workspace.id, identity.userId, 601);
        await catalog.trashWorkspace(workspace.id, identity.userId, 602);

        await expect(
          catalog.listWorkspaces({
            kind: 'project',
            teamId: team.id,
            projectId: trashProject,
          }),
        ).resolves.toEqual([]);
        await expect(
          catalog.listWorkspaces({
            kind: 'recent',
            teamId: team.id,
            userId: identity.userId,
          }),
        ).resolves.toEqual([]);

        const project = await catalog.createProject({
          id: projectId('trash-project'),
          teamId: team.id,
          name: 'Trash destination',
          actorId: identity.userId,
          at: 603,
        });
        const projectWorkspace = await catalog.createWorkspace({
          id: workspaceId('trash-project-workspace'),
          name: 'Trash from project',
          location: { kind: 'project', teamId: team.id, projectId: project.id },
          actorId: identity.userId,
          at: 604,
        });
        await catalog.trashWorkspace(projectWorkspace.id, identity.userId, 605);
        await expect(
          catalog.listWorkspaces({
            kind: 'project',
            teamId: team.id,
            projectId: project.id,
          }),
        ).resolves.toEqual([]);
      });
    });

    it('returns all-and-only current-user visited live workspaces across Projects in Recent order', async () => {
      await withHarness(factory, 'visits', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const otherUserId = userId(`other:${identity.userId}`);
        const team = await catalog.getCurrentTeam();
        if (!team) throw new Error('Fixture requires a bootstrapped team');
        const project = await catalog.createProject({
          id: projectId('recent-project'),
          teamId: team.id,
          name: 'Recent project',
          actorId: identity.userId,
          at: 700,
        });
        // Recent spans projects, so the case needs two: the bootstrap-seeded
        // one and the project it authored above.
        const otherLocation = {
          kind: 'project' as const,
          teamId: team.id,
          projectId: await ownProject(
            catalog,
            team.id,
            identity.userId,
            'recent-other',
          ),
        };
        const projectLocation = {
          kind: 'project' as const,
          teamId: team.id,
          projectId: project.id,
        };
        const create = async (
          id: string,
          sortAt: number,
          location: typeof otherLocation | typeof projectLocation,
        ) =>
          catalog.createWorkspace({
            id: workspaceId(id),
            name: id,
            location,
            actorId: identity.userId,
            at: sortAt,
          });
        const newestOther = await create(
          'recent-newest-other',
          701,
          otherLocation,
        );
        const tiedOther = await create('recent-tied-other', 702, otherLocation);
        const tiedProject = await create(
          'recent-tied-project',
          703,
          projectLocation,
        );
        const unvisitedProject = await create(
          'recent-unvisited-project',
          704,
          projectLocation,
        );
        const otherUserOnly = await create(
          'recent-other-user',
          705,
          otherLocation,
        );
        const trashedVisitedProject = await create(
          'recent-trashed-project',
          706,
          projectLocation,
        );

        await catalog.recordVisit(newestOther.id, identity.userId, 710);
        await catalog.recordVisit(newestOther.id, identity.userId, 730);
        await catalog.recordVisit(newestOther.id, identity.userId, 715);
        await catalog.recordVisit(tiedOther.id, identity.userId, 720);
        await catalog.recordVisit(tiedProject.id, identity.userId, 720);
        await catalog.recordVisit(otherUserOnly.id, otherUserId, 999);
        await catalog.recordVisit(newestOther.id, otherUserId, 998);
        await catalog.recordVisit(
          trashedVisitedProject.id,
          identity.userId,
          1_000,
        );
        await catalog.trashWorkspace(
          trashedVisitedProject.id,
          identity.userId,
          1_001,
        );

        const recent = await catalog.listWorkspaces({
          kind: 'recent',
          teamId: team.id,
          userId: identity.userId,
        });
        const expectedMembers = new Set([
          newestOther.id,
          tiedOther.id,
          tiedProject.id,
        ]);
        expect(new Set(recent.map((item) => item.id))).toEqual(expectedMembers);
        expect(recent).toHaveLength(expectedMembers.size);
        expect(recent.map((item) => item.id)).not.toContain(
          unvisitedProject.id,
        );
        expect(recent.map((item) => item.id)).not.toContain(
          otherUserOnly.id,
        );
        expect(recent.map((item) => item.id)).not.toContain(
          trashedVisitedProject.id,
        );
        expect(recent.find((item) => item.id === newestOther.id)).toMatchObject(
          {
            location: {
              kind: 'project',
              projectId: otherLocation.projectId,
            },
            lastOpenedAt: 730,
          },
        );
        expect(recent.find((item) => item.id === tiedProject.id)).toMatchObject(
          {
            location: { kind: 'project', projectId: project.id },
            lastOpenedAt: 720,
          },
        );

        const tiedExpected = [tiedOther, tiedProject]
          .sort((left, right) => {
            if (left.sortKey !== right.sortKey) {
              return left.sortKey < right.sortKey ? -1 : 1;
            }
            return left.id < right.id ? -1 : left.id === right.id ? 0 : 1;
          })
          .map((workspace) => workspace.id);
        expect(
          recent.map((item: WorkspaceSummary) => [item.id, item.lastOpenedAt]),
        ).toEqual([
          [newestOther.id, 730],
          [tiedExpected[0], 720],
          [tiedExpected[1], 720],
        ]);
      });
    });

    it('notifies subscribers after mutations and honors unsubscribe', async () => {
      await withHarness(factory, 'subscriptions', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const team = await catalog.getCurrentTeam();
        if (!team) throw new Error('Fixture requires a bootstrapped team');
        const listener = vi.fn();
        const unsubscribe = catalog.subscribe(listener);
        const callsBeforeMutation = listener.mock.calls.length;

        await catalog.createProject({
          id: projectId('notify-project'),
          teamId: team.id,
          name: 'Notify',
          actorId: identity.userId,
          at: 800,
        });
        expect(listener.mock.calls.length).toBeGreaterThan(callsBeforeMutation);
        const callsBeforeUnsubscribe = listener.mock.calls.length;

        unsubscribe();
        await catalog.createProject({
          id: projectId('silent-project'),
          teamId: team.id,
          name: 'Silent',
          actorId: identity.userId,
          at: 801,
        });
        expect(listener).toHaveBeenCalledTimes(callsBeforeUnsubscribe);
      });
    });

    it('does not persist a visit whose write is already cancelled', async () => {
      await withHarness(factory, 'cancelled-visit', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const team = await catalog.getCurrentTeam();
        if (!team) throw new Error('Fixture requires a bootstrapped team');
        const workspace = await catalog.createWorkspace({
          id: workspaceId('cancelled-visit-workspace'),
          name: 'Cancelled visit',
          location: {
            kind: 'project',
            teamId: team.id,
            projectId: await ownProject(
              catalog,
              team.id,
              identity.userId,
              'cancelled-visit',
            ),
          },
          actorId: identity.userId,
          at: 800,
        });
        const controller = new AbortController();
        controller.abort();

        await expect(
          catalog.recordVisit(workspace.id, identity.userId, 801, {
            signal: controller.signal,
          }),
        ).rejects.toMatchObject({ name: 'AbortError' });
        await expect(
          catalog.listWorkspaces({
            kind: 'recent',
            teamId: team.id,
            userId: identity.userId,
          }),
        ).resolves.toEqual([]);
      });
    });
  });
}
