import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { SourceImportIR } from '@repo/engine/import';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import { importFigFile } from '@/features/figma-import/importFigFile';
import { importJob } from '@/features/import-jobs/core/importJobs';
import { fakeDocuments } from '../import-jobs/_fakeDocuments';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from '../workspace-catalog/_fakeCatalog';

vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  canCollectProduct: () => true,
  trackProduct: () => {},
}));

const imported = {
  ...createNode('frame', {}),
  id: 'figma-frame',
  name: 'Hero',
};
const ir: SourceImportIR = {
  pages: [
    {
      meta: { name: 'Figma page' },
      nodes: [imported],
      rootIds: [imported.id],
      imageNodeAssets: new Map(),
    },
  ],
  assets: new Map(),
  warnings: [],
};
vi.mock(
  '@/features/figma-import/background/convertFigFileInBackground',
  () => ({ convertFigFileInBackground: async () => ir }),
);

const workspaceId = 'figma-into-user-work';
afterEach(
  () =>
    new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(workspaceDbName(workspaceId));
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    }),
);

it('keeps a page the user drew on and imports beside it', async () => {
  // The user draws on the created page before the content is written.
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
      doc.renamePage(page.id, 'My page');
      return { doc, close: () => doc.destroy() };
    },
  } as unknown as WorkspaceDocumentService;
  const result = await importFigFile(new File([], 'Landing.fig'), {
    catalog: createFakeWorkspaceCatalog().catalog,
    location: { kind: 'project', teamId: fakeTeamId, projectId: fakeProjectId },
    documents,
    reference: fakeDocuments.reference,
    generateId: () => workspaceId,
  });
  await vi.waitFor(() => expect(importJob(workspaceId)).toBeUndefined());

  const doc = await WorkspaceDoc.open({ workspaceId });
  try {
    const [mine, added] = doc.getPages();
    expect(mine!.name).toBe('My page');
    expect(mine!.sceneGraph.getNode('figma-frame')).toBeUndefined();
    expect(mine!.sceneGraph.getNode('mine')).toBeDefined();
    expect(added!.name).toBe('Figma page');
    expect(added!.sceneGraph.getNode('figma-frame')).toBeDefined();
  } finally {
    await doc.destroy();
  }
  result.dispose();
});
