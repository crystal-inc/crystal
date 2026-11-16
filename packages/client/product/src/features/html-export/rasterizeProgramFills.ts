import { createNode } from '@repo/engine/nodes';
import { isProgramPaint, type Fill } from '@repo/paint';
import type { SceneGraphLike } from '@repo/engine/scene';
import { fromWorkspace, print } from '@repo/crystal-format';
import { createSceneRasterizer, type SceneRasterizerV1 } from '@repo/renderer';
import { getActiveTextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import { WorkspaceDoc } from '@repo/workspace';
import { getClientHost } from '@/platform';
import { renderLocalLook } from '@/features/agent/local/editor-requests/renderLocalLook';
import { programFillKey } from './programFillKey';
import { editorFontResourceSource } from '@/features/agent/local/editor-requests/localEditorFonts';

/** Device pixels per unit of a still: sharp on a retina display. */
const STILL_SCALE = 2;
/** A still's longest side; a larger box is drawn at a lower density. */
const STILL_MAX_EDGE_PX = 4096;

let rasterizer: SceneRasterizerV1 | undefined;

/**
 * Draw every visible program fill of the nodes under `rootIds` as a still —
 * its first frame (time 0, no pointer), over the node's box — for an HTML
 * export, which cannot run a program. Each fill is drawn alone, on a plain
 * rectangle of the node's size in a document of its own, by the same detached
 * renderer the design agent's `look` uses, so the canvas is never touched.
 * A fill that cannot be drawn is left out; the export then omits it.
 */
export async function rasterizeProgramFills(
  doc: WorkspaceDoc,
  graph: SceneGraphLike,
  rootIds: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const stills = new Map<string, string>();
  const provider = getActiveTextLayoutMetricsProvider();
  if (!provider) return stills;
  const seen = new Set<string>();
  const queue = [...rootIds];
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...graph.getChildIds(id));
    const node = graph.getNode(id);
    if (!node) continue;
    const fills = node.components.fills?.fills ?? [];
    for (const [index, fill] of fills.entries()) {
      if (!fill.visible || !isProgramPaint(fill.paint)) continue;
      const definition = doc.programs.get(fill.paint.programId);
      if (!definition) continue;
      signal?.throwIfAborted();
      const { width, height } = node.components.transform;
      if (!(width > 0 && height > 0)) continue;
      const still = await drawStill(
        definition,
        // The export applies the fill's opacity and blend to the still.
        { ...fill, opacity: 1, visible: true, blendMode: 'normal' },
        width,
        height,
        provider,
        signal,
      );
      if (still) stills.set(programFillKey(id, index), still);
    }
  }
  return stills;
}

async function drawStill(
  definition: NonNullable<ReturnType<WorkspaceDoc['programs']['get']>>,
  fill: Fill,
  width: number,
  height: number,
  provider: NonNullable<ReturnType<typeof getActiveTextLayoutMetricsProvider>>,
  signal?: AbortSignal,
): Promise<string | null> {
  const scratch = await WorkspaceDoc.createEphemeral({
    workspaceId: 'html-export-program-still',
    workspaceName: 'Program still',
  });
  try {
    const page = scratch.getPages()[0];
    if (!page) return null;
    scratch.programs.upsert(definition);
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width, height, rotation: 0 },
      fills: { fills: [fill] },
    });
    page.sceneGraph.addNode(node);
    const result = await renderLocalLook(
      {
        op: 'render',
        documentId: scratch.id,
        crystal: print(fromWorkspace(scratch)),
        pageId: page.id,
        rootIds: [node.id],
        maxEdgePx: STILL_MAX_EDGE_PX,
        maxScale: STILL_SCALE,
        background: null,
      },
      {
        provider,
        rasterizer: (rasterizer ??= createSceneRasterizer(
          getClientHost().detachedRenderer,
        )),
        fonts: editorFontResourceSource,
        images: async () => undefined,
        ...(signal ? { signal } : {}),
      },
    );
    return result.ok ? `data:image/png;base64,${result.pngBase64}` : null;
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  } finally {
    scratch.destroy();
  }
}
