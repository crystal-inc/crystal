import { findScenePage } from '../engine/scenePage';
import type { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { SerializeSvgOptions } from '@repo/engine/svg-export';

/** Resolve the page-qualified component source for the graph being exported. */
export function svgExportSceneContext(
  doc: WorkspaceDoc | null,
  graph: SceneGraphLike,
): SerializeSvgOptions['scene'] {
  if (!doc) return undefined;
  const page = findScenePage(doc, graph);
  return page ? { pageId: page.id, components: doc.componentIndex } : undefined;
}
