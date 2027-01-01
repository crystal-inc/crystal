import { effectiveSceneGraph } from '@repo/renderer';
import type { SceneGraph, SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasSession } from '../workspace/canvasSession';
import { requireGraph } from '@/features/editor/core/stores/scene';
import {
  readEditorExportChannel,
  type RasterExportChannel,
} from '@/features/editor/core/engine/editorExportCapability';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { effectiveExportReader } from './effectiveExportReader';

/** What an export reads: the document, its canonical page graph, and the
 *  effective graph (live previews included) the export is drawn from. */
export interface ExportSource {
  doc: WorkspaceDoc | null;
  canonicalGraph: SceneGraph;
  graph: SceneGraphLike;
}

/** The graph an export reads, from the given canvas or the active editor. */
export function resolveExportSource(canvas?: CanvasSession): ExportSource {
  const doc = canvas?.document ?? getCurrentDoc();
  const canonicalGraph = canvas?.binding.getGraph() ?? requireGraph();
  const graph = canvas?.getLocalScene()
    ? effectiveSceneGraph(canonicalGraph, canvas.getLocalScene()!)
    : effectiveExportReader(doc, canonicalGraph);
  return { doc, canonicalGraph, graph };
}

/** The render-core export channel of the given canvas or the active editor;
 *  `null` until the engine is up. */
export function resolveExportChannel(
  canvas?: CanvasSession,
): RasterExportChannel | null {
  return canvas ? canvas.getExportChannel() : readEditorExportChannel();
}
