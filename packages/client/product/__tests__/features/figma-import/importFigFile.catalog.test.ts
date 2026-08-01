import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SourceImportIR } from '@repo/engine/import';
import type { ProjectId } from '@repo/workspace';
import { workspaceDbName } from '@repo/workspace';
import { importFigFile } from '@/features/figma-import/importFigFile';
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
