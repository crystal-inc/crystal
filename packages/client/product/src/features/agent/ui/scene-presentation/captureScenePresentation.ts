import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { attachedCanvasScene } from '@/features/editor/core/workspace/attachedCanvasScene';
import {
  captureAgentCanvasGeometry,
  readAgentCanvasGeometry,
} from '../agentCanvasGeometry';
import type { ScenePresentationBatch } from './AgentSceneAnimation';
import { collectInsertedBlocks } from '../insert-reveal/collectInsertedBlocks';
import { planInsertedContent } from '../insert-reveal/insertedContentPolicy';

export type ScenePresentationReader = (
  ids: readonly string[],
) => ScenePresentationBatch;
const heightOf = (
  quad: NonNullable<ReturnType<typeof readAgentCanvasGeometry>>,
) => Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y);

/** Any existing frame getting taller, plus inserted frame backgrounds inside a frame.
 * Canvas Sections are organizational ancestors, so they do not change this policy.
 */
export function captureScenePresentation(
  session: CanvasSession,
  isGrowing: (id: string) => boolean = () => false,
  oldGeometry = captureAgentCanvasGeometry(session),
  readGeometry = (id: string) => readAgentCanvasGeometry(session, id),
): ScenePresentationReader {
  const attached = attachedCanvasScene(session);
  const before = attached?.graph.getAllNodes();
  const pageId = attached?.page.id;
  // Per-row emitted facts; released after layout settles or the next canonical row.
  const emittedHeights = new Map<string, number>();
  const emittedInsertions = new Set<string>();
  return (ids) => {
    const graph = attachedCanvasScene(session)?.graph;
    if (
      !before ||
      !graph ||
      session.signal.aborted ||
      attachedCanvasScene(session)?.page.id !== pageId
    )
      return { frames: [], inserted: [] };
    const candidates = new Set(ids);
    for (const id of ids)
      for (const ancestor of graph.getAncestors(id))
        candidates.add(ancestor.id);
    const frames: ScenePresentationBatch['frames'][number][] = [];
    const backgrounds = new Set<string>();
    const cancelled: string[] = [];
    for (const id of candidates) {
      const node = graph.getNode(id);
      if (
        !node ||
        node.type !== 'frame' ||
        node.components.instance ||
        node.components.componentSet
      )
        continue;
      const ancestors = graph.getAncestors(id);
      if (
        !before.has(id) &&
        !ancestors.some(
          (ancestor) =>
            before.has(ancestor.id) &&
            ancestor.type === 'frame' &&
            !ancestor.components.componentSet,
        )
      )
        continue;
      const quad = readGeometry(id);
      const old = oldGeometry(id);
      if (!quad) continue;
      const toHeight = heightOf(quad);
      const fromHeight = old ? heightOf(old) : 0;
      if (old && toHeight < fromHeight - 0.5) cancelled.push(id);
      if (!Number.isFinite(toHeight) || toHeight <= fromHeight + 0.5) continue;
      backgrounds.add(id);
      if (
        emittedHeights.get(id) === toHeight ||
        (!emittedHeights.has(id) && emittedHeights.size >= 256)
      )
        continue;
      emittedHeights.set(id, toHeight);
      frames.push({
        nodeId: id,
        ancestorIds: ancestors.map((ancestor) => ancestor.id),
        fromHeight,
        toHeight,
      });
    }
    const inserted: ScenePresentationBatch['inserted'][number][] = [];
    const plan = planInsertedContent(
      collectInsertedBlocks(graph, (id) => before.has(id), ids),
    );
    for (const { nodeId: id, revealStep } of plan.items) {
      if (emittedInsertions.has(id) || emittedInsertions.size >= 256) continue;
      const ancestors = graph.getAncestors(id);
      // Keep tiny ordinary inserts immediate. Do not consume their insertion fact:
      // a Hug height can resolve after this read and still require background-first reveal.
      if (
        !plan.sequential &&
        !ancestors.some(
          (ancestor) => backgrounds.has(ancestor.id) || isGrowing(ancestor.id),
        )
      )
        continue;
      emittedInsertions.add(id);
      inserted.push({
        nodeId: id,
        revealStep,
        ancestorIds: ancestors.map((ancestor) => ancestor.id),
      });
    }
    return { frames, inserted, ...(cancelled.length ? { cancelled } : {}) };
  };
}
