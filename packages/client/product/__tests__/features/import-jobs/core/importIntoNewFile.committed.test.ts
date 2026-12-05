import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import {
  CommittedWorkspaceError,
  type CommittedWorkspace,
} from '@/features/workspace-catalog';
import {
  importIntoNewFile,
  type NewFileImport,
} from '@/features/import-jobs/core/importIntoNewFile';
import { importJob } from '@/features/import-jobs/core/importJobs';
import { fakeDocuments } from '../_fakeDocuments';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from '../../workspace-catalog/_fakeCatalog';

const register = vi.hoisted(() => ({ fails: null as unknown }));
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  canCollectProduct: () => true,
  trackProduct: () => {},
}));
vi.mock(
  '@/features/workspace-catalog/application/registerImportedWorkspace',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/workspace-catalog/application/registerImportedWorkspace')
    >()),
    registerImportedWorkspace: async () => {
      throw register.fails;
    },
  }),
);

const workspaceId = 'created-on-server';
afterEach(
  () =>
    new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(workspaceDbName(workspaceId));
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    }),
);

it('fills a file the server created even when its setup did not finish', async () => {
  register.fails = new CommittedWorkspaceError(
    {
      runtime: { subscribeEvents: () => () => {} },
      origin: { resource: { kind: 'workspace', id: workspaceId } },
      phase: 'metadata',
    } as unknown as CommittedWorkspace,
    new Error('metadata unavailable'),
  );
  const spec: NewFileImport<string> = {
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
  };
  const fake = createFakeWorkspaceCatalog();
  const result = await importIntoNewFile(spec, {
    catalog: fake.catalog,
    location: { kind: 'project', teamId: fakeTeamId, projectId: fakeProjectId },
    documents: fakeDocuments,
    reference: fakeDocuments.reference,
  });

  expect(result.workspaceId).toBe(workspaceId);
  await vi.waitFor(() => expect(importJob(workspaceId)).toBeUndefined());
  const doc = await WorkspaceDoc.open({ workspaceId });
  try {
    expect(doc.getPages()[0]!.sceneGraph.getNode('imported')?.name).toBe(
      'Hero',
    );
  } finally {
    await doc.destroy();
  }
  result.dispose();
});
