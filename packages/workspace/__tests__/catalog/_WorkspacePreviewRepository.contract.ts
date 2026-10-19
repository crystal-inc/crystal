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
  run: (catalog: WorkspaceCatalog, previews: WorkspacePreviewRepository) => Promise<void>,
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
  const manifest = await previews.commitGeneration({ lease, asset: bytes, at: at + 1 });
  if (!manifest) throw new Error('Expected preview generation to commit');
  return manifest;
}

export function defineWorkspacePreviewRepositoryContract(
  factory: WorkspacePreviewRepositoryContractHarnessFactory,
): void {
  describe('WorkspacePreviewRepository adapter contract', () => {
    it('marks a newer revision stale without clearing the valid reference', async () => {
      await withRepository(factory, 'mark-stale', async (catalog, previews) => {
        const id = workspaceId('preview-mark-stale');
        await createWorkspace(catalog, id);
        const fresh = await commit(previews, id, 'revision-1', 1);
        const stale = await markStale(previews, id, 'revision-2', 3);

        expect(stale).toMatchObject({
          targetRevision: 'revision-2',
          renderedRevision: 'revision-1',
          reference: fresh.reference,
          status: 'stale',
        });
      });
    });

    it.each([
      ['legacy background', '3', '4:dark'],
      ['light to dark', '4:light', '4:dark'],
      ['dark to light', '4:dark', '4:light'],
    ])(
      'hides a %s image until the matching appearance is committed',
      async (scope, previousVersion, rendererVersion) => {
        await withRepository(
          factory,
          `appearance-${scope}`,
          async (catalog, previews) => {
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
            if (!fresh?.reference) throw new Error('Expected the matching preview');
            await expect(previews.readAsset(fresh.reference)).resolves.toEqual(
              asset(36),
            );
          },
        );
      },
    );

    it('does not issue a second unexpired generation lease', async () => {
      await withRepository(factory, 'unexpired-lease', async (catalog, previews) => {
        const id = workspaceId('preview-unexpired-lease');
        await createWorkspace(catalog, id);
        await markStale(previews, id, 'revision', 1);
        const first = await previews.beginGeneration({
          workspaceId: id, sourceRevision: 'revision', firstPageId: 'first-page', at: 2, leaseMs: 10,
        });
        const second = await previews.beginGeneration({
          workspaceId: id, sourceRevision: 'revision', firstPageId: 'first-page', at: 3, leaseMs: 10,
        });

        expect(first).not.toBeNull();
        expect(second).toBeNull();
      });
    });

    it('keeps an active identical-target lease when stale is observed again', async () => {
      await withRepository(factory, 'idempotent-stale-lease', async (catalog, previews) => {
        const id = workspaceId('preview-idempotent-stale-lease');
        await createWorkspace(catalog, id);
        await markStale(previews, id, 'revision', 1);
        const lease = await previews.beginGeneration({
          workspaceId: id, sourceRevision: 'revision', firstPageId: 'first-page', at: 2, leaseMs: 10,
        });
        if (!lease) throw new Error('Expected a lease');

        await expect(markStale(previews, id, 'revision', 3)).resolves.toMatchObject({
          status: 'generating', lease,
        });
        await expect(previews.beginGeneration({
          workspaceId: id, sourceRevision: 'revision', firstPageId: 'first-page', at: 3, leaseMs: 10,
        })).resolves.toBeNull();
      });
    });

    it('keeps a fresh identical-target reference when stale is observed again', async () => {
      await withRepository(factory, 'idempotent-stale-fresh', async (catalog, previews) => {
        const id = workspaceId('preview-idempotent-stale-fresh');
        await createWorkspace(catalog, id);
        const fresh = await commit(previews, id, 'revision', 1);

        await expect(markStale(previews, id, 'revision', 3)).resolves.toMatchObject({
          status: 'fresh', renderedRevision: 'revision', reference: fresh.reference,
        });
      });
    });

    it('replaces an expired generation lease', async () => {
      await withRepository(factory, 'expired-lease', async (catalog, previews) => {
        const id = workspaceId('preview-expired-lease');
        await createWorkspace(catalog, id);
        const fresh = await commit(previews, id, 'revision-1', 1);
        await markStale(previews, id, 'revision-2', 3);
        const first = await previews.beginGeneration({
          workspaceId: id, sourceRevision: 'revision-2', firstPageId: 'first-page', at: 4, leaseMs: 5,
        });
        await expect(previews.getManifest(id, 9)).resolves.toMatchObject({
          status: 'stale', reference: fresh.reference,
        });
        const second = await previews.beginGeneration({
          workspaceId: id, sourceRevision: 'revision-2', firstPageId: 'first-page', at: 9, leaseMs: 5,
        });

        expect(first).not.toBeNull();
        expect(second).toMatchObject({ sourceRevision: 'revision-2' });
        expect(second?.id).not.toBe(first?.id);
      });
    });

    it('reads many manifests positionally, without persisting the expiry it reports', async () => {
      await withRepository(factory, 'batch-read', async (catalog, previews) => {
        const withPreview = workspaceId('preview-batch-one');
        const withoutPreview = workspaceId('preview-batch-two');
        await createWorkspace(catalog, withPreview);
        await createWorkspace(catalog, withoutPreview);
        await commit(previews, withPreview, 'revision-1', 1);
        await markStale(previews, withPreview, 'revision-2', 3);
        await previews.beginGeneration({
          workspaceId: withPreview, sourceRevision: 'revision-2', firstPageId: 'first-page', at: 4, leaseMs: 5,
        });

        // Positional, including the absent one — a caller pairs results with the
        // ids it asked for.
        const [leased, missing] = await previews.getManifests(
          [withPreview, withoutPreview],
          6,
        );
        expect(leased).toMatchObject({ status: 'generating' });
        expect(missing).toBeNull();

        // Past expiry the SAME record reads as stale...
        await expect(previews.getManifests([withPreview], 9)).resolves.toMatchObject([
          { status: 'stale' },
        ]);
        // ...but reading never wrote that back: asking again before expiry
        // still reports the live lease.
        await expect(previews.getManifests([withPreview], 6)).resolves.toMatchObject([
          { status: 'generating' },
        ]);
        await expect(previews.getManifests([], 6)).resolves.toEqual([]);
      });
    });

    it('publishes a matching asset and updates the summary projection only on commit', async () => {
      await withRepository(factory, 'commit-projection', async (catalog, previews) => {
        const id = workspaceId('preview-commit-projection');
        const projectId = await createWorkspace(catalog, id);
        const team = await catalog.getCurrentTeam();
        if (!team) throw new Error('Fixture requires a bootstrapped team');
        await markStale(previews, id, 'revision', 1);
        const before = await catalog.listWorkspaces({ kind: 'project', teamId: team.id, projectId });
        expect(before[0]?.thumbnail).toBeNull();
        const fresh = await commit(previews, id, 'revision-2', 3, asset(4, 5, 6));
        const bytes = await previews.readAsset(fresh.reference!);
        const after = await catalog.listWorkspaces({ kind: 'project', teamId: team.id, projectId });

        expect(fresh.reference).toBeTruthy();
        expect(bytes).toEqual(asset(4, 5, 6));
        expect(after[0]?.thumbnail).toBe(fresh.reference);
      });
    });

    it('does not publish a lease superseded by a newer stale revision', async () => {
      await withRepository(factory, 'superseded-commit', async (catalog, previews) => {
        const id = workspaceId('preview-superseded-commit');
        await createWorkspace(catalog, id);
        const fresh = await commit(previews, id, 'revision-0', 1, asset(7));
        await markStale(previews, id, 'revision-1', 3);
        const lease = await previews.beginGeneration({
          workspaceId: id, sourceRevision: 'revision-1', firstPageId: 'first-page', at: 4, leaseMs: 20,
        });
        if (!lease) throw new Error('Expected a lease');
        await markStale(previews, id, 'revision-2', 5);

        await expect(previews.commitGeneration({ lease, asset: asset(9), at: 6 })).resolves.toBeNull();
        await expect(previews.getManifest(id, 6)).resolves.toMatchObject({
          targetRevision: 'revision-2', renderedRevision: 'revision-0', reference: fresh.reference, status: 'stale',
        });
        await expect(previews.readAsset(fresh.reference!)).resolves.toEqual(asset(7));
      });
    });

    it('records failure without clearing the prior reference', async () => {
      await withRepository(factory, 'failure-preserves-asset', async (catalog, previews) => {
        const id = workspaceId('preview-failure-preserves-asset');
        await createWorkspace(catalog, id);
        const fresh = await commit(previews, id, 'revision-1', 1);
        await markStale(previews, id, 'revision-2', 3);
        const lease = await previews.beginGeneration({
          workspaceId: id, sourceRevision: 'revision-2', firstPageId: 'first-page', at: 4, leaseMs: 20,
        });
        if (!lease) throw new Error('Expected a lease');

        await expect(previews.failGeneration({ lease, at: 5 })).resolves.toMatchObject({
          reference: fresh.reference, renderedRevision: 'revision-1', status: 'failed',
        });
      });
    });
  });
}
