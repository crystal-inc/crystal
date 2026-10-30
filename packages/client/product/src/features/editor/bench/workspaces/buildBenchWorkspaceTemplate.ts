import {
  collectAssets,
  fromWorkspace,
  pack,
  print,
} from '@repo/crystal-format';
import {
  WorkspaceDoc,
  type WorkspaceBinaryResourceBundle,
} from '@repo/workspace';
import { buildBenchScene } from '../buildBenchScene';
import { isModernBenchScene } from '../modern/catalog';
import { populateModernBench } from '../modern/populateModernBench';
import type { BenchWorkspaceSceneId } from './benchWorkspaces';

/**
 * A complete document state holding one bench scene.
 *
 * The state is a template: its recorded identity is a placeholder, and the
 * store that turns it into a workspace re-addresses it to that workspace's id.
 */
export async function buildBenchWorkspaceTemplate(
  sceneId: BenchWorkspaceSceneId,
  resources: WorkspaceBinaryResourceBundle,
): Promise<{ snapshot: Uint8Array; file: Uint8Array }> {
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: `bench-template-${sceneId}`,
    workspaceName: sceneId,
  });
  try {
    if (isModernBenchScene(sceneId)) {
      await populateModernBench(doc, sceneId, resources);
    } else {
      const graph = doc.getPages()[0]?.sceneGraph;
      if (!graph) throw new Error('Benchmark workspace has no page');
      await doc.atomic('Build benchmark', () =>
        buildBenchScene(graph, sceneId),
      );
    }
    const model = fromWorkspace(doc);
    const assets = await collectAssets(doc, model);
    return {
      snapshot: doc.captureSnapshot().update,
      file: pack({
        text: print(model),
        images: assets.images,
        fonts: assets.fonts,
      }),
    };
  } finally {
    doc.destroy();
  }
}
