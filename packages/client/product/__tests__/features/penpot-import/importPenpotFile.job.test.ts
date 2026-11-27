import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { SourceImportIR } from '@repo/engine/import';
import type { GeometryProjectionEnvironment } from '@repo/renderer/geometry-projection';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import { importPenpotFile } from '@/features/penpot-import/importPenpotFile';
import { PenpotImportError } from '@/features/penpot-import/PenpotImportError';
import { importJob } from '@/features/import-jobs/core/importJobs';
import { fakeDocuments } from '../import-jobs/_fakeDocuments';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from '../workspace-catalog/_fakeCatalog';

const mocks = vi.hoisted(() => ({
  tracked: [] as { type?: string; source?: string; code?: string }[],
  parse: vi.fn(),
}));
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  canCollectProduct: () => true,
  trackProduct: (data: { type?: string }) => mocks.tracked.push(data),
}));
vi.mock(
  '@/features/penpot-import/background/parsePenpotFileInBackground',
  () => ({ parsePenpotFileInBackground: mocks.parse }),
);

const imported = {
  ...createNode('frame', {}),
  id: 'penpot-frame',
  name: 'Hero',
};
const ir: SourceImportIR = {
  pages: [
    {
      meta: { name: 'Penpot page' },
      nodes: [imported],
      rootIds: [imported.id],
      imageNodeAssets: new Map(),
    },
  ],
  assets: new Map(),
  warnings: [{ feature: 'Blend mode', reason: 'replaced' }],
};
vi.mock('@/features/penpot-import/convertToSourceIR', () => ({
  convertPenpotFileToSourceIR: () => ir,
}));

// The file stays handed off to the editor after a test: each test has its own.
let workspaceId = '';
beforeEach(() => {
  workspaceId = `penpot-job-${crypto.randomUUID()}`;
  mocks.tracked.length = 0;
  mocks.parse.mockReset();
});
afterEach(
  () =>
    new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(workspaceDbName(workspaceId));
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    }),
);

function start(documents: WorkspaceDocumentService = fakeDocuments) {
  return importPenpotFile(new File([], 'Landing.penpot'), {
    catalog: createFakeWorkspaceCatalog().catalog,
    location: { kind: 'project', teamId: fakeTeamId, projectId: fakeProjectId },
    documents,
    reference: fakeDocuments.reference,
    environment: {} as GeometryProjectionEnvironment,
    generateId: () => workspaceId,
  });
}

it('fails in the job with a retry, counts the failure and the warnings as penpot', async () => {
  mocks.parse.mockRejectedValueOnce(
    new PenpotImportError('unsupported-format', 'old export'),
  );
  mocks.parse.mockResolvedValue({ files: [] });
  const result = await start();
  expect(result.warnings).toEqual([]);
  await vi.waitFor(() => expect(importJob(workspaceId)?.status).toBe('failed'));
  expect(mocks.tracked).toContainEqual({
    type: 'import.failed',
    source: 'penpot',
    code: 'invalid-page',
  });

  const failed = importJob(workspaceId);
  if (failed?.status === 'failed') failed.retry();
  await vi.waitFor(() => expect(importJob(workspaceId)).toBeUndefined());
  const doc = await WorkspaceDoc.open({ workspaceId });
  try {
    expect(doc.getPages()[0]!.sceneGraph.getNode('penpot-frame')).toBeDefined();
  } finally {
    await doc.destroy();
  }
  expect(mocks.tracked).toContainEqual(
    expect.objectContaining({ type: 'import.warning', source: 'penpot' }),
  );
  result.dispose();
});

it('keeps a page the user drew on and imports beside it', async () => {
  mocks.parse.mockResolvedValue({ files: [] });
  const documents = {
    ...fakeDocuments,
    open: async (ref: { workspaceId: string }) => {
      const doc = await WorkspaceDoc.open({ workspaceId: ref.workspaceId });
      const page = doc.getPages()[0]!;
      await doc.atomic('Draw', () => {
        page.sceneGraph.addNode(
          { ...createNode('rect', {}), id: 'mine', name: 'Mine' },
          null,
        );
      });
      return { doc, close: () => doc.destroy() };
    },
  } as unknown as WorkspaceDocumentService;
  const result = await start(documents);
  await vi.waitFor(() => expect(importJob(workspaceId)).toBeUndefined());

  const doc = await WorkspaceDoc.open({ workspaceId });
  try {
    const [mine, added] = doc.getPages();
    expect(mine!.sceneGraph.getNode('mine')).toBeDefined();
    expect(mine!.sceneGraph.getNode('penpot-frame')).toBeUndefined();
    expect(added!.name).toBe('Penpot page');
    expect(added!.sceneGraph.getNode('penpot-frame')).toBeDefined();
  } finally {
    await doc.destroy();
  }
  result.dispose();
});

it('refuses a file over the size limit before any file exists', async () => {
  const catalog = createFakeWorkspaceCatalog().catalog;
  const huge = new File([], 'Huge.penpot');
  Object.defineProperty(huge, 'size', { value: Number.MAX_SAFE_INTEGER });
  await expect(
    importPenpotFile(huge, {
      catalog,
      location: {
        kind: 'project',
        teamId: fakeTeamId,
        projectId: fakeProjectId,
      },
      documents: fakeDocuments,
      reference: fakeDocuments.reference,
    }),
  ).rejects.toBeInstanceOf(PenpotImportError);
  expect(catalog.createWorkspace).not.toHaveBeenCalled();
});
