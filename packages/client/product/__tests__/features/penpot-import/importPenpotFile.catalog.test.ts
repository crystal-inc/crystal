import { hostedCreatedWorkspaceFixture } from '../workspace-catalog/_hostedCreatedWorkspace';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SourceImportIR } from '@repo/engine/import';
import type { GeometryProjectionEnvironment } from '@repo/renderer/geometry-projection';
import type { ProjectId } from '@repo/workspace';
import { workspaceDbName } from '@repo/workspace';
import { importPenpotFile } from '@/features/penpot-import/importPenpotFile';
import { fakeDocuments } from '../import-jobs/_fakeDocuments';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../workspace-catalog/_fakeCatalog';

const ir: SourceImportIR = {
  pages: [
    {
      meta: { name: 'Page 1' },
      nodes: [],
      rootIds: [],
      imageNodeAssets: new Map(),
    },
  ],
  assets: new Map(),
  warnings: [],
};

vi.mock('@/features/penpot-import/parsePenpotFile', () => ({
  assertPenpotInputSize: vi.fn(),
  parsePenpotFile: vi.fn(async () => ({
    files: [{ id: 'file-id', name: 'Penpot Library', features: [], pages: [] }],
  })),
}));
vi.mock('@/features/penpot-import/convertToSourceIR', () => ({
  convertPenpotFileToSourceIR: vi.fn(() => ir),
}));

const workspaceIds = new Set<string>();

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(request.error ?? new Error(`Failed to delete ${name}`));
  });
}

afterEach(async () => {
  await Promise.all(
    [...workspaceIds].map((workspaceId) =>
      deleteDatabase(workspaceDbName(workspaceId)),
    ),
  );
  workspaceIds.clear();
});

describe('importPenpotFile catalog registration', () => {
  it('registers a current Penpot archive at the requested project location', async () => {
    const fake = createFakeWorkspaceCatalog();
    const projectId = 'project-1' as ProjectId;
    const environment = {} as GeometryProjectionEnvironment;
    const result = await importPenpotFile(
      new File([], 'Penpot Library.penpot'),
      {
        catalog: fake.catalog,
        documents: fakeDocuments,
        reference: fakeDocuments.reference,
        location: { kind: 'project', teamId: fakeTeamId, projectId },
        environment,
        generateId: () => 'penpot-canonical-id',
        now: () => 75,
      },
    );
    workspaceIds.add(result.workspaceId);
    result.dispose();

    expect(result.workspaceId).toBe('penpot-canonical-id');
    expect(fake.catalog.createWorkspace).toHaveBeenCalledWith({
      id: 'penpot-canonical-id',
      name: 'Penpot Library',
      location: { kind: 'project', teamId: fakeTeamId, projectId },
      actorId: fakeUserId,
      at: 75,
    });
  });
});

it('preserves the actual captured V2 parent and committed scoped child for penpot', async () => {
  const fake = createFakeWorkspaceCatalog();
  const location = {
    kind: 'project' as const,
    teamId: fakeTeamId,
    projectId: 'hosted-parent' as ProjectId,
  };
  const fixture = hostedCreatedWorkspaceFixture(
    signedInProductAuth().session,
    location,
  );
  const id = 'hosted-penpot-' + crypto.randomUUID();
  fixture.expectCreate(id);
  try {
    const result = await importPenpotFile(new File([], 'Hosted.penpot'), {
      catalog: fake.catalog,
      documents: fakeDocuments,
      reference: fakeDocuments.reference,
      location,
      environment: {} as GeometryProjectionEnvironment,
      hosted: {
        runtime: fixture.runtime,
        origin: fixture.runtime.links.capture({
          kind: 'project',
          id: location.projectId,
        }),
      },
      generateId: () => id,
    });
    expect(result.workspaceId).toBe(id);
    expect(result.committed?.origin).toMatchObject({
      endpoint: fixture.runtime.scope.endpoint,
      accountId: fixture.runtime.scope.userId,
      sessionId: fixture.runtime.scope.sessionId,
      resource: { kind: 'workspace', id },
    });
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
    result.dispose();
  } finally {
    fixture.destroy();
    vi.unstubAllGlobals();
  }
});

it('runs the original pre-register admission before any metadata or local producer exists for penpot', async () => {
  const fake = createFakeWorkspaceCatalog();
  const pause = new Error('Paused before metadata');
  const beforeRegister = vi.fn(async () => {
    throw pause;
  });
  await expect(
    importPenpotFile(new File([], 'Paused.penpot'), {
      catalog: fake.catalog,
      documents: fakeDocuments,
      reference: fakeDocuments.reference,
      location: {
        kind: 'project',
        teamId: fakeTeamId,
        projectId: 'parent' as ProjectId,
      },
      environment: {} as GeometryProjectionEnvironment,
      beforeRegister,
    }),
  ).rejects.toBe(pause);
  expect(beforeRegister).toHaveBeenCalledOnce();
  expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  expect(fake.catalog.getLocalIdentity).not.toHaveBeenCalled();
});
