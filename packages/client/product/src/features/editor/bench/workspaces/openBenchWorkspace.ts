import type { WorkspaceId } from '@repo/workspace';
import {
  createWorkspaceFromCrystalFile,
  type CreateCrystalWorkspaceOptions,
} from '@/features/crystal-file/importCrystalFile';
import {
  BENCH_WORKSPACE_SCENES,
  type BenchWorkspaceSceneId,
} from './benchWorkspaces';

interface OpenBenchWorkspaceOptions extends CreateCrystalWorkspaceOptions {
  /** Endpoint + account, never the short-lived session id. */
  scopeKey: string;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  signal: AbortSignal;
  fetchFile?: (
    sceneId: BenchWorkspaceSceneId,
    signal: AbortSignal,
  ) => Promise<File>;
}

async function readPreparedFile(
  sceneId: BenchWorkspaceSceneId,
  signal: AbortSignal,
): Promise<File> {
  const url = new URL(
    '/__dev/bench-workspaces/' + sceneId + '.crystal',
    import.meta.url,
  );
  const response = await fetch(url, { signal });
  if (!response.ok)
    throw new Error(
      'Benchmark templates are unavailable. Start the local development stack to prepare them.',
    );
  const scene = BENCH_WORKSPACE_SCENES.find(
    (entry) => entry.sceneId === sceneId,
  )!;
  return new File([await response.arrayBuffer()], `${scene.name}.crystal`, {
    type: 'application/zip',
  });
}

/** Devtools-only: use the ordinary importer, then open an ordinary workspace. */
export async function openBenchWorkspace(
  sceneId: BenchWorkspaceSceneId,
  options: OpenBenchWorkspaceOptions,
): Promise<{ workspaceId: string; dispose(): void }> {
  const {
    storage,
    scopeKey,
    signal,
    fetchFile = readPreparedFile,
    ...importOptions
  } = options;
  const assertCurrent = () => {
    signal.throwIfAborted();
    options.assertCurrent?.();
    options.hosted?.runtime.scope.assertActive();
  };
  assertCurrent();
  const key = `crystal.dev.prepared-bench.v1:${scopeKey}:${sceneId}`;
  const prior = storage.getItem(key);
  if (prior) {
    const workspace = await options.catalog.getWorkspace(prior as WorkspaceId);
    assertCurrent();
    if (workspace && workspace.trashedAt === null)
      return { workspaceId: workspace.id, dispose() {} };
    storage.removeItem(key);
  }
  const file = await fetchFile(sceneId, signal);
  assertCurrent();
  const imported = await createWorkspaceFromCrystalFile(file, {
    ...importOptions,
    assertCurrent,
  });
  try {
    assertCurrent();
    if (imported.warnings.length)
      throw new Error(
        'The prepared benchmark could not be imported without changes.',
      );
    // Only a completed import can become the next click's target. Never derive
    // an editor id for a document that the server may not have prepared yet.
    storage.setItem(key, imported.workspaceId);
    return imported;
  } catch (error) {
    imported.dispose();
    throw error;
  }
}
