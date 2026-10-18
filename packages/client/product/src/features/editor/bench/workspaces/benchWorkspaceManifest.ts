import {
  BENCH_PROJECT_ID_PREFIX,
  BENCH_PROJECT_NAME,
  BENCH_WORKSPACE_SCENES,
  benchWorkspaceIdPrefix,
} from './benchWorkspaces';

/**
 * What a store needs to turn the bench templates into one account's project:
 * the names, the identity prefixes (the account id completes each identity)
 * and the template file holding each scene's document state.
 */
export interface BenchWorkspaceManifest {
  version: 1;
  project: { name: string; idPrefix: string };
  workspaces: {
    sceneId: string;
    name: string;
    idPrefix: string;
    file: string;
  }[];
}

export const BENCH_WORKSPACE_MANIFEST_FILE = 'manifest.json';

export function benchWorkspaceManifest(): BenchWorkspaceManifest {
  return {
    version: 1,
    project: { name: BENCH_PROJECT_NAME, idPrefix: BENCH_PROJECT_ID_PREFIX },
    workspaces: BENCH_WORKSPACE_SCENES.map(({ sceneId, name }) => ({
      sceneId,
      name,
      idPrefix: benchWorkspaceIdPrefix(sceneId),
      file: `${sceneId}.ystate`,
    })),
  };
}
