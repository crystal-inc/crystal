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
        expect(team.name).toBe('Default');
        expect(team.createdBy).toBe(identity.userId);
        await close(first);

        const reopened = await open();
        await expect(reopened.getLocalIdentity()).resolves.toEqual(identity);
        await expect(reopened.getCurrentTeam()).resolves.toEqual(team);
      });
    });

    it('lists the stored Teams, including the bootstrap Default', async () => {
      await withHarness(factory, 'list-teams', async ({ open }) => {
        const catalog = await open();
        const current = await catalog.getCurrentTeam();

        const teams = await catalog.listTeams();

        expect(teams.map(({ id }) => id)).toContain(current.id);
        expect(teams.find(({ id }) => id === current.id)).toEqual(current);
      });
    });

    /**
     * Deliberately the ALREADY-CURRENT Team: the port has no Team-creation
     * method, so this is the only switch every adapter can make, and the user
     * requirement is precisely that it still goes through the contract rather
     * than short-circuiting. Durability of a switch to a DIFFERENT Team needs a
     * second Team and is covered by the local adapter's own suite.
     */
    it('treats selecting the already-current Team as a real write, not a no-op', async () => {
      await withHarness(factory, 'switch-team', async ({ open, close }) => {
        const first = await open();
        const target = await first.getCurrentTeam();

        const result = await first.setCurrentTeam(target.id);

        expect(result).toEqual({ ok: true, team: target });
        await expect(first.getCurrentTeam()).resolves.toEqual(target);
        await close(first);

        const reopened = await open();
        await expect(reopened.getCurrentTeam()).resolves.toEqual(target);
      });
    });

    it('rejects an unknown Team with a structured failure and changes nothing', async () => {
      await withHarness(factory, 'switch-missing-team', async ({ open }) => {
        const catalog = await open();
        const before = await catalog.getCurrentTeam();
        const missing = teamId('team-that-does-not-exist');

        const result = await catalog.setCurrentTeam(missing);

        expect(result).toEqual({
          ok: false,
          reason: 'MissingTeam',
          teamId: missing,
        });
        await expect(catalog.getCurrentTeam()).resolves.toEqual(before);
      });
    });

    it('durably restores representative catalog state only after destroy and reopen', async () => {
      await withHarness(factory, 'durability', async ({ open, close }) => {
        const first = await open();
        const identity = await first.getLocalIdentity();
        const team = await first.getCurrentTeam();
        const editor = userId(`editor:${identity.userId}`);
        const project = await first.createProject({
          id: projectId('durable-project'),
          teamId: team.id,
          name: 'Durable project',
          actorId: identity.userId,
          at: 10,
        });
        const moved = await first.createWorkspace({
          id: workspaceId('durable-moved'),
          name: 'Before rename',
          location: {
            kind: 'draft',
            teamId: team.id,
            ownerId: identity.userId,
          },
          actorId: identity.userId,
          at: 11,
        });
        const recentDraft = await first.createWorkspace({
          id: workspaceId('durable-recent-draft'),
          name: 'Recent draft',
          location: {
            kind: 'draft',
            teamId: team.id,
            ownerId: identity.userId,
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
        await first.recordVisit(recentDraft.id, identity.userId, 35);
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
            kind: 'drafts',
            teamId: team.id,
            userId: identity.userId,
          }),
        ).resolves.toContainEqual(
          expect.objectContaining({ id: recentDraft.id }),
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
            id: recentDraft.id,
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

    it('creates current-user Drafts and returns them only from that Draft query', async () => {
      await withHarness(factory, 'draft-ownership', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const team = await catalog.getCurrentTeam();
        const draft = await catalog.createWorkspace({
          id: workspaceId('contract-draft'),
          name: 'Private draft',
          location: {
            kind: 'draft',
            teamId: team.id,
            ownerId: identity.userId,
          },
          actorId: identity.userId,
          at: 200,
        });
        const otherOwnerId = userId(`other:${identity.userId}`);
        const otherOwnerDraft = await catalog.createWorkspace({
          id: workspaceId('contract-other-owner-draft'),
          name: 'Another owner draft',
          location: {
            kind: 'draft',
            teamId: team.id,
            ownerId: otherOwnerId,
          },
          actorId: otherOwnerId,
          at: 201,
        });

        expect(draft.location).toEqual({
          kind: 'draft',
          teamId: team.id,
          ownerId: identity.userId,
        });
        const currentUserDrafts = await catalog.listWorkspaces({
          kind: 'drafts',
          teamId: team.id,
          userId: identity.userId,
        });
        expect(currentUserDrafts).toContainEqual(
          expect.objectContaining({ id: draft.id }),
        );
        expect(
          currentUserDrafts.map((workspace) => workspace.id),
        ).not.toContain(otherOwnerDraft.id);
        await expect(
          catalog.listWorkspaces({
            kind: 'drafts',
            teamId: team.id,
            userId: userId('another-user'),
          }),
        ).resolves.toEqual([]);
      });
    });

    it('rejects Project placement when the Project is absent or belongs to another Team', async () => {
      await withHarness(factory, 'project-validation', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const team = await catalog.getCurrentTeam();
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

        const draft = await catalog.createWorkspace({
          ...base,
          id: workspaceId('move-validation-workspace'),
          location: {
            kind: 'draft',
            teamId: team.id,
            ownerId: identity.userId,
          },
        });
        await expect(
          catalog.moveWorkspace({
            id: draft.id,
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
          kind: 'drafts',
          teamId: team.id,
          userId: identity.userId,
        });
        expect(unchanged?.location.kind).toBe('draft');
      });
    });

    it('renames a Workspace and updates audit metadata without changing identity', async () => {
      await withHarness(factory, 'rename', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const team = await catalog.getCurrentTeam();
        const workspace = await catalog.createWorkspace({
          id: workspaceId('rename-workspace'),
          name: 'Before',
          location: {
            kind: 'draft',
            teamId: team.id,
            ownerId: identity.userId,
          },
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
          kind: 'drafts',
          teamId: team.id,
          userId: identity.userId,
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
          kind: 'drafts',
          teamId: team.id,
          userId: identity.userId,
        });
        expect(unchanged?.name).toBe('After');
      });
    });

    it('moves a Workspace Draft → Project → current-user Draft atomically', async () => {
      await withHarness(factory, 'move', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const team = await catalog.getCurrentTeam();
        const project = await catalog.createProject({
          id: projectId('move-project'),
          teamId: team.id,
          name: 'Destination',
          actorId: identity.userId,
          at: 500,
        });
        const workspace = await catalog.createWorkspace({
          id: workspaceId('move-workspace'),
          name: 'Movable',
          location: {
            kind: 'draft',
            teamId: team.id,
            ownerId: identity.userId,
          },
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
            kind: 'drafts',
            teamId: team.id,
            userId: identity.userId,
          }),
        ).resolves.toEqual([]);

        await catalog.moveWorkspace({
          id: workspace.id,
          location: {
            kind: 'draft',
            teamId: team.id,
            ownerId: identity.userId,
          },
          actorId: identity.userId,
          at: 503,
        });
        const [movedBack] = await catalog.listWorkspaces({
          kind: 'drafts',
          teamId: team.id,
          userId: identity.userId,
        });
        expect(movedBack).toMatchObject({
          location: {
            kind: 'draft',
            teamId: team.id,
            ownerId: identity.userId,
          },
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
        const workspace = await catalog.createWorkspace({
          id: workspaceId('trash-workspace'),
          name: 'Trash me',
          location: {
            kind: 'draft',
            teamId: team.id,
            ownerId: identity.userId,
          },
          actorId: identity.userId,
          at: 600,
        });
        await catalog.recordVisit(workspace.id, identity.userId, 601);
        await catalog.trashWorkspace(workspace.id, identity.userId, 602);

        await expect(
          catalog.listWorkspaces({
            kind: 'drafts',
            teamId: team.id,
            userId: identity.userId,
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

    it('returns all-and-only current-user visited live Draft and Project workspaces in Recent order', async () => {
      await withHarness(factory, 'visits', async ({ open }) => {
        const catalog = await open();
        const identity = await catalog.getLocalIdentity();
        const otherUserId = userId(`other:${identity.userId}`);
        const team = await catalog.getCurrentTeam();
        const project = await catalog.createProject({
          id: projectId('recent-project'),
          teamId: team.id,
          name: 'Recent project',
          actorId: identity.userId,
          at: 700,
        });
        const draftLocation = {
          kind: 'draft' as const,
          teamId: team.id,
          ownerId: identity.userId,
        };
        const projectLocation = {
          kind: 'project' as const,
          teamId: team.id,
          projectId: project.id,
        };
        const create = async (
          id: string,
          sortAt: number,
          location: typeof draftLocation | typeof projectLocation,
        ) =>
          catalog.createWorkspace({
            id: workspaceId(id),
            name: id,
            location,
            actorId: identity.userId,
            at: sortAt,
          });
        const newestDraft = await create(
          'recent-newest-draft',
          701,
          draftLocation,
        );
        const tiedDraft = await create('recent-tied-draft', 702, draftLocation);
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
        const otherUserOnlyDraft = await create(
          'recent-other-user-draft',
          705,
          draftLocation,
        );
        const trashedVisitedProject = await create(
          'recent-trashed-project',
          706,
          projectLocation,
        );

        await catalog.recordVisit(newestDraft.id, identity.userId, 710);
        await catalog.recordVisit(newestDraft.id, identity.userId, 730);
        await catalog.recordVisit(newestDraft.id, identity.userId, 715);
        await catalog.recordVisit(tiedDraft.id, identity.userId, 720);
        await catalog.recordVisit(tiedProject.id, identity.userId, 720);
        await catalog.recordVisit(otherUserOnlyDraft.id, otherUserId, 999);
        await catalog.recordVisit(newestDraft.id, otherUserId, 998);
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
          newestDraft.id,
          tiedDraft.id,
          tiedProject.id,
        ]);
        expect(new Set(recent.map((item) => item.id))).toEqual(expectedMembers);
        expect(recent).toHaveLength(expectedMembers.size);
        expect(recent.map((item) => item.id)).not.toContain(
          unvisitedProject.id,
        );
        expect(recent.map((item) => item.id)).not.toContain(
          otherUserOnlyDraft.id,
        );
        expect(recent.map((item) => item.id)).not.toContain(
          trashedVisitedProject.id,
        );
        expect(recent.find((item) => item.id === newestDraft.id)).toMatchObject(
          {
            location: { kind: 'draft' },
            lastOpenedAt: 730,
          },
        );
        expect(recent.find((item) => item.id === tiedProject.id)).toMatchObject(
          {
            location: { kind: 'project', projectId: project.id },
            lastOpenedAt: 720,
          },
        );

        const tiedExpected = [tiedDraft, tiedProject]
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
          [newestDraft.id, 730],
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
        const workspace = await catalog.createWorkspace({
          id: workspaceId('cancelled-visit-workspace'),
          name: 'Cancelled visit',
          location: {
            kind: 'draft',
            teamId: team.id,
            ownerId: identity.userId,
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
