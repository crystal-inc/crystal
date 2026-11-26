import { hostedCreatedWorkspaceFixture } from '../workspace-catalog/_hostedCreatedWorkspace';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SourceImportIR } from '@repo/engine/import';
import type { ProjectId } from '@repo/workspace';
import { workspaceDbName } from '@repo/workspace';
import { importFigFile } from '@/features/figma-import/importFigFile';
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

vi.mock('@/features/figma-import/parseFigFile', () => ({
  assertFigInputSize: vi.fn(),
  parseFigFile: vi.fn(async () => ({
    nodeChanges: [],
    blobs: [],
    zipImages: new Map(),
  })),
}));
vi.mock('@/features/figma-import/buildTree', () => ({
  buildTree: vi.fn(() => ({
    children: [{ type: 'CANVAS', node: { name: 'Page 1' }, children: [] }],
  })),
}));
vi.mock('@/features/figma-import/convertNode', () => ({
  buildComponentLibrary: vi.fn(() => new Map()),
}));
vi.mock('@/features/figma-import/convertToSourceIR', () => ({
  convertFigmaTreeToSourceIR: vi.fn(() => ir),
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

describe('importFigFile catalog registration', () => {
  it('registers the canonical imported id at the requested project location', async () => {
    const fake = createFakeWorkspaceCatalog();
    const projectId = 'project-1' as ProjectId;

    const result = await importFigFile(new File([], 'Landing.fig'), {
      catalog: fake.catalog,
      documents: fakeDocuments,
      reference: fakeDocuments.reference,
      location: { kind: 'project', teamId: fakeTeamId, projectId },
      generateId: () => 'figma-canonical-id',
      now: () => 50,
    });
    workspaceIds.add(result.workspaceId);
    result.dispose();

    expect(result.workspaceId).toBe('figma-canonical-id');
    expect(fake.catalog.createWorkspace).toHaveBeenCalledWith({
      id: 'figma-canonical-id',
      name: 'Landing',
      location: { kind: 'project', teamId: fakeTeamId, projectId },
      actorId: fakeUserId,
      at: 50,
    });
  });
});

it('preserves the actual captured V2 parent and committed scoped child for fig', async () => {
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
  const id = 'hosted-fig-' + crypto.randomUUID();
  fixture.expectCreate(id);
  try {
    const result = await importFigFile(new File([], 'Hosted.fig'), {
      catalog: fake.catalog,
      documents: fakeDocuments,
      reference: fakeDocuments.reference,
      location,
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

it('runs the original pre-register admission before any metadata or local producer exists', async () => {
  const fake = createFakeWorkspaceCatalog();
  const pause = new Error('Paused before metadata');
  const beforeRegister = vi.fn(async () => {
    throw pause;
  });
  await expect(
    importFigFile(new File([], 'Paused.fig'), {
      catalog: fake.catalog,
      documents: fakeDocuments,
      reference: fakeDocuments.reference,
      location: {
        kind: 'project',
        teamId: fakeTeamId,
        projectId: 'parent' as ProjectId,
      },
      beforeRegister,
    }),
  ).rejects.toBe(pause);
  expect(beforeRegister).toHaveBeenCalledOnce();
  expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  expect(fake.catalog.getLocalIdentity).not.toHaveBeenCalled();
});
