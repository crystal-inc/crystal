import { useSceneStore } from '../stores/scene';
import type { CanvasSession } from '../workspace/canvasSession';
import { exportFilename } from './exportFilename';
import { resolveExportSource } from './exportSource';
import { notifyExportError, runExport, type RunExportInput } from './runExport';

/**
 * Keep the clicked page and filenames while each file takes its turn. What keeps
 * several files from being made is said once.
 */
export async function exportNodes(
  exports: readonly RunExportInput[],
  canvas?: CanvasSession,
): Promise<void> {
  if (!exports.length) return;
  const { doc, canonicalGraph, graph } = resolveExportSource(canvas);
  const scene = canvas?.binding.state.scene ?? useSceneStore;
  const files = exports.flatMap((input) => {
    const node = graph.getNode(input.nodeId);
    return node
      ? [{ input, filename: exportFilename(node.name, input.setting) }]
      : [];
  });
  const said = new Set<string>();
  const notice = (message: string) => {
    if (said.has(message)) return;
    said.add(message);
    notifyExportError(message);
  };
  for (const { input, filename } of files) {
    if (canvas?.signal.aborted || doc?.ydoc.isDestroyed) return;
    if (!canonicalGraph.getNode(input.nodeId)) continue;
    const shown = scene.getState().graph === canonicalGraph;
    if (!shown && !doc) return;
    const result = await runExport(input, canvas, {
      filename,
      notice,
      ...(!shown &&
        doc && {
          page: { doc, graph: canonicalGraph, signal: canvas?.signal },
        }),
    });
    if (result.error?.code === 'save-cancelled') return;
  }
}
