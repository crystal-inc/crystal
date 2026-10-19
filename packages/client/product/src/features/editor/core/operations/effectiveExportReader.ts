import type { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraphLike } from '@repo/engine/scene';
import { effectiveSceneGraph } from '@repo/renderer';
import { getCurrentLocalScene } from '../engine/currentLocalScene';
import { getDocumentPresence } from '../engine/presenceProvider';

/** Read the captured document/page's rendered geometry, never another view's. */
export function effectiveExportReader(
  doc: WorkspaceDoc | null,
  canonicalGraph: SceneGraphLike,
): SceneGraphLike {
  if (!doc) return canonicalGraph;
  const scene = getCurrentLocalScene(getDocumentPresence(doc));
  return scene?.isBasedOn(canonicalGraph)
    ? effectiveSceneGraph(canonicalGraph, scene)
    : canonicalGraph;
}
