import { expect, it, vi } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { localLibraryFixture } from '../features/workspace-runtime/_library';
import { prepareNativeScenario } from '@/features/e2e-fixtures/prepareNativeScenario';
it('publishes the fixture in the native namespace and never creates an IndexedDB shadow', async () => {
  const lib = localLibraryFixture('fixture-native', false),
    register = vi.fn(async () => {});
  const deleting = vi.spyOn(indexedDB, 'deleteDatabase');
  const imported = await prepareNativeScenario({
    namespace: lib.storage,
    workspaceId: 'native-document',
    workspaceName: 'Fixture',
    register,
    populate: async (doc) => {
      doc.renamePage(doc.getPages()[0]!.id, 'Native fixture');
    },
  });
  await imported.dispose();
  expect(register).toHaveBeenCalledOnce();
  expect(deleting).not.toHaveBeenCalled();
  const reopened = await WorkspaceDoc.open({
    workspaceId: 'native-document',
    storage: lib.storage.forDocument('native-document'),
  });
  expect(reopened.getPages()[0]!.name).toBe('Native fixture');
  await reopened.destroy();
  deleting.mockRestore();
});
