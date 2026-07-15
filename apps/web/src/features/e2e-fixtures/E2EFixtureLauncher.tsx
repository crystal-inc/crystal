import { useRef, useState } from 'react';
import { WorkspaceDoc, createWorkspaceIndex, workspaceDbName } from '@repo/workspace';
import { useNavigation } from '@/app/router';
import { buildE2EFixture, type E2EFixture } from './buildE2EFixture';

const WORKSPACE_ID = 'e2e-single-rectangle';
const WORKSPACE_NAME = 'E2E single rectangle';

function deleteWorkspaceDatabase(onBlocked: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(workspaceDbName(WORKSPACE_ID));
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('Failed to delete E2E fixture database'));
    // A blocked request is still live: another connection must close before the
    // browser can finish it. Surface progress without turning that notification
    // into a terminal failure.
    request.onblocked = onBlocked;
  });
}

type WorkspaceIndex = Awaited<ReturnType<typeof createWorkspaceIndex>>;
type OpenWorkspaceDoc = Awaited<ReturnType<typeof WorkspaceDoc.open>>;

async function prepareFixture(
  fixture: E2EFixture,
  onBlocked: () => void,
  onPrepared: () => void,
): Promise<void> {
  let index: WorkspaceIndex | null = null;
  let staleDoc: OpenWorkspaceDoc | null = null;
  let doc: OpenWorkspaceDoc | null = null;
  let destructiveWorkStarted = false;

  try {
    index = await createWorkspaceIndex();
    // Set the phase marker before the mutation so a throwing implementation is
    // compensated too (it may have mutated before throwing).
    destructiveWorkStarted = true;
    index.removeWorkspace(WORKSPACE_ID);

    staleDoc = await WorkspaceDoc.open({
      workspaceId: WORKSPACE_ID,
      workspaceName: WORKSPACE_NAME,
    });
    const staleDocToDestroy = staleDoc;
    staleDoc = null;
    await staleDocToDestroy.destroy();
    await deleteWorkspaceDatabase(onBlocked);

    index.addWorkspace({ id: WORKSPACE_ID, name: WORKSPACE_NAME });

    doc = await WorkspaceDoc.open({
      workspaceId: WORKSPACE_ID,
      workspaceName: WORKSPACE_NAME,
    });
    const page = doc.getPages()[0];
    if (!page) throw new Error('E2E fixture workspace has no page');

    await doc.atomic('Prepare E2E fixture', () => {
      for (const rootId of page.sceneGraph.getRootIds()) {
        page.sceneGraph.removeNode(rootId);
      }
      buildE2EFixture(page.sceneGraph, fixture);
    });

    const docToDestroy = doc;
    doc = null;
    await docToDestroy.destroy();
    const indexToDestroy = index;
    index = null;
    await indexToDestroy.destroy();

    // Navigation is part of the transaction boundary: a synchronous routing
    // failure is compensated just like a seed failure.
    onPrepared();
  } catch (primaryError) {
    const cleanupErrors: unknown[] = [];
    const safely = async (operation: () => void | Promise<void>) => {
      try {
        await operation();
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
    };

    if (doc) {
      const docToDestroy = doc;
      doc = null;
      await safely(() => docToDestroy.destroy());
    }
    if (staleDoc) {
      const staleDocToDestroy = staleDoc;
      staleDoc = null;
      await safely(() => staleDocToDestroy.destroy());
    }

    if (destructiveWorkStarted) {
      let cleanupIndex = index;
      index = null;
      if (!cleanupIndex) {
        try {
          cleanupIndex = await createWorkspaceIndex();
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
      }
      if (cleanupIndex) {
        await safely(() => cleanupIndex.removeWorkspace(WORKSPACE_ID));
        await safely(() => cleanupIndex.destroy());
      }
      await safely(() => deleteWorkspaceDatabase(onBlocked));
    } else if (index) {
      const indexToDestroy = index;
      index = null;
      await safely(() => indexToDestroy.destroy());
    }

    if (cleanupErrors.length > 0) {
      console.error(
        '[E2EFixtureLauncher] cleanup failed after fixture preparation error',
        new AggregateError(cleanupErrors),
      );
    }
    throw primaryError;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Failed to prepare E2E fixture';
}

export function E2EFixtureLauncher() {
  const { navigate } = useNavigation();
  const inFlight = useRef<Promise<void> | null>(null);
  const [running, setRunning] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openFixture = (fixture: E2EFixture): void => {
    if (inFlight.current) return;

    setRunning(true);
    setBlocked(false);
    setError(null);

    const operation = prepareFixture(
      fixture,
      () => setBlocked(true),
      () => navigate({ screen: 'editor', workspaceId: WORKSPACE_ID }),
    )
      .catch((reason: unknown) => setError(errorMessage(reason)))
      .finally(() => {
        if (inFlight.current !== operation) return;
        inFlight.current = null;
        setRunning(false);
        setBlocked(false);
      });
    // The ref assignment is synchronous, so a second event in the same React
    // batch observes and joins the current lifecycle before state can render.
    inFlight.current = operation;
  };

  return (
    <>
      <button
        type="button"
        disabled={running}
        onClick={() => openFixture('single-rectangle')}
      >
        Open E2E fixture: single rectangle
      </button>
      {blocked && <p role="status">Waiting for fixture database deletion to finish…</p>}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
