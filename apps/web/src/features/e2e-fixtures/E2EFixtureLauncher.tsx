import { WorkspaceDoc, createWorkspaceIndex, workspaceDbName } from '@repo/workspace';
import { useNavigation } from '@/app/router';
import { buildE2EFixture, type E2EFixture } from './buildE2EFixture';

const WORKSPACE_ID = 'e2e-single-rectangle';
const WORKSPACE_NAME = 'E2E single rectangle';

function deleteWorkspaceDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(workspaceDbName(WORKSPACE_ID));
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('Failed to delete E2E fixture database'));
    request.onblocked = () => reject(new Error('E2E fixture database deletion was blocked'));
  });
}

export function E2EFixtureLauncher() {
  const { navigate } = useNavigation();

  const openFixture = async (fixture: E2EFixture): Promise<void> => {
    const index = await createWorkspaceIndex();

    try {
      index.removeWorkspace(WORKSPACE_ID);

      const staleDoc = await WorkspaceDoc.open({
        workspaceId: WORKSPACE_ID,
        workspaceName: WORKSPACE_NAME,
      });
      await staleDoc.destroy();
      await deleteWorkspaceDatabase();

      index.addWorkspace({ id: WORKSPACE_ID, name: WORKSPACE_NAME });

      const doc = await WorkspaceDoc.open({
        workspaceId: WORKSPACE_ID,
        workspaceName: WORKSPACE_NAME,
      });
      try {
        const page = doc.getPages()[0];
        if (!page) throw new Error('E2E fixture workspace has no page');

        await doc.atomic('Prepare E2E fixture', () => {
          for (const rootId of page.sceneGraph.getRootIds()) {
            page.sceneGraph.removeNode(rootId);
          }
          buildE2EFixture(page.sceneGraph, fixture);
        });
      } finally {
        await doc.destroy();
      }
    } finally {
      await index.destroy();
    }

    navigate({ screen: 'editor', workspaceId: WORKSPACE_ID });
  };

  return (
    <button type="button" onClick={() => void openFixture('single-rectangle')}>
      Open E2E fixture: single rectangle
    </button>
  );
}
