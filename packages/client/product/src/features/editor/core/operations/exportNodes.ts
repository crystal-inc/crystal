import { resolveExportChannelTarget } from '@repo/engine/export';
import type { SceneGraphLike } from '@repo/engine/scene';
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
    if (!shown && !isDrawnAlone(graph, input)) {
      notice(`${input.setting.format.toUpperCase()} export failed`);
      continue;
    }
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

/** Whether a file shows its layer only. What is around one, as in a slice, can be
 *  drawn while its page is shown; an SVG is written from the page itself. */
function isDrawnAlone(
  graph: SceneGraphLike,
  { nodeId, setting }: RunExportInput,
): boolean {
  return (
    setting.format === 'svg' ||
    resolveExportChannelTarget(
      graph,
      nodeId,
      setting.contentsOnly ?? true,
      false,
    )?.contentsOnly === true
  );
}
