import type { ExportSetting } from '@repo/engine/nodes';
import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { exportNodes } from '@/features/editor/core/operations/exportNodes';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/** Quick single-format export when a node has no configured settings: a vector
 *  SVG (the always-available format). */
const DEFAULT_QUICK_EXPORT: ExportSetting = {
  format: 'svg',
  scale: 1,
  suffix: '',
  contentsOnly: true,
};

/**
 * THIN UI wrapper (canvas context-menu "Export…"): read the live selection,
 * early-return on empty, and export each selected node. A node with configured
 * `exportSettings` exports every one; a node with none gets the default quick
 * SVG export. Delegates to the `exportNodes` op (which downloads + reports
 * never-silently).
 */
export async function exportSelectionFromContext(
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  if (!source) return;
  const selectedIds = sceneSelectionNodeIds(source.selection);
  if (selectedIds.size === 0) return;

  const graph = source.graph ?? requireGraph();
  const exports = [...selectedIds].flatMap((nodeId) => {
    const node = graph.getNode(nodeId);
    if (!node) return [];
    const configured = node.components.exportSettings?.settings ?? [];
    const toRun = configured.length > 0 ? configured : [DEFAULT_QUICK_EXPORT];
    return toRun.map((setting) => ({ nodeId, setting }));
  });
  await exportNodes(exports, canvas);
}
