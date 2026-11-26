import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import { importIntoNewFile } from '@/features/import-jobs/core/importIntoNewFile';
import { importJob } from '@/features/import-jobs/core/importJobs';
import { claimDocumentHandoff } from '@/features/workspace-runtime/documentHandoff';
import { fakeDocuments } from '../_fakeDocuments';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from '../../workspace-catalog/_fakeCatalog';

vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  canCollectProduct: () => false,
  trackProduct: () => {},
}));

const created = new Set<string>();
afterEach(async () => {
  for (const id of created)
    await new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(workspaceDbName(id));
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    });
  created.clear();
});

it('keeps the imported file loaded until the editor holds it', async () => {
  const leases: { doc: WorkspaceDoc; close: ReturnType<typeof vi.fn> }[] = [];
  const documents = {
    ...fakeDocuments,
    open: async (ref: { workspaceId: string }) => {
      const doc = await WorkspaceDoc.open({ workspaceId: ref.workspaceId });
      const lease = { doc, close: vi.fn(() => doc.destroy()) };
      leases.push(lease);
      return lease;
    },
  } as unknown as WorkspaceDocumentService;
  const result = await importIntoNewFile(
    {
      source: 'figma',
      workspaceName: 'Landing',
      prepare: async () => 'Hero',
      prepareFailure: () => 'invalid-page',
      write: async (doc, name) => {
        const page = doc.getPages()[0]!;
        await doc.atomic('Import', () => {
          page.sceneGraph.addNode(
            { ...createNode('frame', {}), id: 'imported', name },
            null,
          );
        });
        return [];
      },
    },
    {
      catalog: createFakeWorkspaceCatalog().catalog,
      location: {
        kind: 'project',
        teamId: fakeTeamId,
        projectId: fakeProjectId,
      },
      documents,
      reference: fakeDocuments.reference,
    },
  );
  created.add(result.workspaceId);
  await vi.waitFor(() => expect(importJob(result.workspaceId)).toBeUndefined());

  // The editor opens on the file while the job still holds it.
  const [lease] = leases;
  expect(lease!.close).not.toHaveBeenCalled();
  claimDocumentHandoff(lease!.doc);
  expect(lease!.close).toHaveBeenCalledOnce();
  claimDocumentHandoff(lease!.doc);
  expect(lease!.close).toHaveBeenCalledOnce();
});
