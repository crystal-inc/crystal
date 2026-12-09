import { describe, expect, it } from 'vitest';
import type {
  ProjectId,
  TeamId,
  UserId,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspacePreviewAsset,
  WorkspacePreviewRepository,
} from '../../src';

export interface WorkspacePreviewRepositoryContractHarness {
  open(): Promise<WorkspaceCatalog>;
  cleanup?(): Promise<void>;
}

export type WorkspacePreviewRepositoryContractHarnessFactory = (
  scope: string,
) =>
  | WorkspacePreviewRepositoryContractHarness
  | Promise<WorkspacePreviewRepositoryContractHarness>;

const workspaceId = (value: string) => value as WorkspaceId;
const asset = (...bytes: number[]): WorkspacePreviewAsset => ({
  bytes: new Uint8Array(bytes),
  mimeType: 'image/jpeg',
});

async function withRepository(
  factory: WorkspacePreviewRepositoryContractHarnessFactory,
  scope: string,
  run: (
    catalog: WorkspaceCatalog,
    previews: WorkspacePreviewRepository,
  ) => Promise<void>,
): Promise<void> {
  const harness = await factory(scope);
  const catalog = await harness.open();
  try {
    await run(catalog, catalog.previews);
  } finally {
    await catalog.destroy();
    await harness.cleanup?.();
  }
}

/** Returns the project it placed the fixture in, so a case can list it back. */
async function createWorkspace(
  catalog: WorkspaceCatalog,
  id: WorkspaceId,
): Promise<ProjectId> {
  const [identity, team] = await Promise.all([
    catalog.getLocalIdentity(),
    catalog.getCurrentTeam(),
  ]);
  if (!team) throw new Error('Fixture requires a bootstrapped team');
  const projectId = await ownProject(catalog, team.id, identity.userId, id);
  await catalog.createWorkspace({
    id,
    name: 'Preview fixture',
    location: { kind: 'project', teamId: team.id, projectId },
    actorId: identity.userId,
    at: 0,
  });
  return projectId;
}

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

async function markStale(
  previews: WorkspacePreviewRepository,
  id: WorkspaceId,
  sourceRevision: string,
  at = 0,
) {
  return previews.markStale({
    workspaceId: id,
    sourceRevision,
    firstPageId: 'first-page',
    rendererVersion: '1',
    preset: 'workspace-card-v1',
    width: 960,
    height: 600,
    at,
  });
}

async function commit(
  previews: WorkspacePreviewRepository,
  id: WorkspaceId,
  sourceRevision: string,
  at: number,
  bytes = asset(1, 2, 3),
) {
  await markStale(previews, id, sourceRevision, at);
  const lease = await previews.beginGeneration({
    workspaceId: id,
    sourceRevision,
    firstPageId: 'first-page',
    at,
    leaseMs: 100,
  });
  if (!lease) throw new Error('Expected a preview generation lease');
  const manifest = await previews.commitGeneration({
    lease,
    asset: bytes,
    at: at + 1,
  });
  if (!manifest) throw new Error('Expected preview generation to commit');
  return manifest;
}

export function defineWorkspacePreviewRepositoryContract(
  factory: WorkspacePreviewRepositoryContractHarnessFactory,
): void {
  describe('WorkspacePreviewRepository adapter contract', () => {
    it('keeps last-good bytes through repeated, superseded and failed preview generations', async () => {
      await withRepository(
        factory,
        'preview-revisions',
        async (catalog, previews) => {
          const id = workspaceId('preview-revisions');
          await createWorkspace(catalog, id);
          const fresh = await commit(previews, id, 'revision-0', 1, asset(7));
          await expect(
            markStale(previews, id, 'revision-0', 3),
          ).resolves.toMatchObject({
            status: 'fresh',
            renderedRevision: 'revision-0',
            reference: fresh.reference,
          });
          expect(await markStale(previews, id, 'revision-1', 3)).toMatchObject({
            targetRevision: 'revision-1',
            renderedRevision: 'revision-0',
            reference: fresh.reference,
            status: 'stale',
          });
          const first = await previews.beginGeneration({
            workspaceId: id,
            sourceRevision: 'revision-1',
            firstPageId: 'first-page',
            at: 4,
            leaseMs: 20,
          });
          if (!first) throw new Error('Expected the first lease');

          await markStale(previews, id, 'revision-2', 5);
          await expect(
            previews.commitGeneration({ lease: first, asset: asset(9), at: 6 }),
          ).resolves.toBeNull();
          await expect(previews.getManifest(id, 6)).resolves.toMatchObject({
            targetRevision: 'revision-2',
            renderedRevision: 'revision-0',
            reference: fresh.reference,
            status: 'stale',
          });
          await expect(previews.readAsset(fresh.reference!)).resolves.toEqual(
            asset(7),
          );

          const second = await previews.beginGeneration({
            workspaceId: id,
            sourceRevision: 'revision-2',
            firstPageId: 'first-page',
            at: 7,
            leaseMs: 20,
          });
          if (!second) throw new Error('Expected the newer lease');
          await expect(
            previews.failGeneration({ lease: second, at: 8 }),
          ).resolves.toMatchObject({
            reference: fresh.reference,
            renderedRevision: 'revision-0',
            status: 'failed',
          });
          await expect(previews.readAsset(fresh.reference!)).resolves.toEqual(
            asset(7),
          );
        },
      );
    });

    it('hides every legacy or mismatched appearance until repaired', async () => {
      await withRepository(
        factory,
        'appearance-repairs',
        async (catalog, previews) => {
          for (const [scope, previousVersion, rendererVersion] of [
            ['legacy background', '3', '4:dark'],
            ['light to dark', '4:light', '4:dark'],
            ['dark to light', '4:dark', '4:light'],
          ] as const) {
            const id = workspaceId(`preview-appearance-${scope}`);
            await createWorkspace(catalog, id);
            const target = {
              workspaceId: id,
              sourceRevision: 'revision',
              firstPageId: 'first-page',
              preset: 'workspace-card-v1' as const,
              width: 960,
              height: 600,
            };
            await previews.markStale({
              ...target,
              rendererVersion: previousVersion,
              at: 1,
            });
            const previousLease = await previews.beginGeneration({
              ...target,
              at: 2,
              leaseMs: 100,
            });
            if (!previousLease) throw new Error('Expected a preview lease');
            const previous = await previews.commitGeneration({
              lease: previousLease,
              asset: asset(255),
              at: 3,
            });
            if (!previous?.reference)
              throw new Error('Expected a preview reference');

            const stale = await previews.markStale({
              ...target,
              rendererVersion,
              at: 4,
            });
            expect(stale).toMatchObject({
              rendererVersion,
              renderedRevision: 'revision',
              generatedAt: 3,
              reference: null,
              status: 'stale',
            });
            await expect(
              previews.readAsset(previous.reference),
            ).resolves.toBeNull();

            const lease = await previews.beginGeneration({
              ...target,
              at: 5,
              leaseMs: 100,
            });
            if (!lease) throw new Error('Expected an appearance repair lease');
            await expect(previews.getManifest(id, 5)).resolves.toMatchObject({
              reference: null,
              status: 'generating',
            });
            await expect(
              previews.failGeneration({ lease, at: 6 }),
            ).resolves.toMatchObject({
              reference: null,
              status: 'failed',
            });

            const retry = await previews.beginGeneration({
              ...target,
              at: 7,
              leaseMs: 100,
            });
            if (!retry) throw new Error('Expected a repair retry lease');
            const fresh = await previews.commitGeneration({
              lease: retry,
              asset: asset(36),
              at: 8,
            });
            expect(fresh).toMatchObject({ rendererVersion, status: 'fresh' });
            if (!fresh?.reference)
              throw new Error('Expected the matching preview');
            await expect(previews.readAsset(fresh.reference)).resolves.toEqual(
              asset(36),
            );
          }
        },
      );
    });

    it('keeps one live lease through repeated notifications and replaces it only at expiry', async () => {
      await withRepository(factory, 'batch-read', async (catalog, previews) => {
        const withPreview = workspaceId('preview-batch-one');
        const withoutPreview = workspaceId('preview-batch-two');
        await createWorkspace(catalog, withPreview);
        await createWorkspace(catalog, withoutPreview);
        const fresh = await commit(previews, withPreview, 'revision-1', 1);
        await markStale(previews, withPreview, 'revision-2', 3);
        const first = await previews.beginGeneration({
          workspaceId: withPreview,
          sourceRevision: 'revision-2',
          firstPageId: 'first-page',
          at: 4,
          leaseMs: 5,
        });
        if (!first) throw new Error('Expected an active lease');

        // Positional, including the absent one — a caller pairs results with the
        // ids it asked for.
        const [leased, missing] = await previews.getManifests(
          [withPreview, withoutPreview],
          6,
        );
        expect(leased).toMatchObject({ status: 'generating' });
        expect(missing).toBeNull();

        // Past expiry the SAME record reads as stale...
        await expect(
          previews.getManifests([withPreview], 9),
        ).resolves.toMatchObject([{ status: 'stale' }]);
        // ...but reading never wrote that back: asking again before expiry
        // still reports the live lease.
        await expect(
          previews.getManifests([withPreview], 6),
        ).resolves.toMatchObject([{ status: 'generating' }]);
        await expect(previews.getManifests([], 6)).resolves.toEqual([]);
        await expect(
          previews.getManifest(withPreview, 9),
        ).resolves.toMatchObject({
          status: 'stale',
          reference: fresh.reference,
        });
        const second = await previews.beginGeneration({
          workspaceId: withPreview,
          sourceRevision: 'revision-2',
          firstPageId: 'first-page',
          at: 9,
          leaseMs: 5,
        });
        expect(second).toMatchObject({ sourceRevision: 'revision-2' });
        expect(second?.id).not.toBe(first.id);

        await markStale(previews, withoutPreview, 'initial', 1);
        const initialRequest = {
          workspaceId: withoutPreview,
          sourceRevision: 'initial',
          firstPageId: 'first-page',
          leaseMs: 10,
        };
        const initial = await previews.beginGeneration({
          ...initialRequest,
          at: 2,
        });
        if (!initial)
          throw new Error(
            'Expected the first lease of an unrendered workspace',
          );
        const repeatedRequest = { ...initialRequest, at: 3 };
        await expect(
          previews.beginGeneration(repeatedRequest),
        ).resolves.toBeNull();
        await expect(
          markStale(previews, withoutPreview, 'initial', 3),
        ).resolves.toMatchObject({
          status: 'generating',
          lease: initial,
          reference: null,
        });
        await expect(
          previews.beginGeneration(repeatedRequest),
        ).resolves.toBeNull();
      });
    });

    it('publishes a matching asset and updates the summary projection only on commit', async () => {
      await withRepository(
        factory,
        'commit-projection',
        async (catalog, previews) => {
          const id = workspaceId('preview-commit-projection');
          const projectId = await createWorkspace(catalog, id);
          const team = await catalog.getCurrentTeam();
          if (!team) throw new Error('Fixture requires a bootstrapped team');
          await markStale(previews, id, 'revision', 1);
          const before = await catalog.listWorkspaces({
            kind: 'project',
            teamId: team.id,
            projectId,
          });
          expect(before[0]?.thumbnail).toBeNull();
          const fresh = await commit(
            previews,
            id,
            'revision-2',
            3,
            asset(4, 5, 6),
          );
          const bytes = await previews.readAsset(fresh.reference!);
          const after = await catalog.listWorkspaces({
            kind: 'project',
            teamId: team.id,
            projectId,
          });

          expect(fresh.reference).toBeTruthy();
          expect(bytes).toEqual(asset(4, 5, 6));
          expect(after[0]?.thumbnail).toBe(fresh.reference);
        },
      );
    });
  });
}
