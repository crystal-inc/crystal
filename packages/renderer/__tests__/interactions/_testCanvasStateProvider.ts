import type { NodeComponents } from '@repo/engine/nodes';
import { planEditIntents, type EditIntent } from '@repo/engine/operations';
import type { SceneGraph, SceneGraphLike } from '@repo/engine/scene';
import { createTestComponentIndex } from '@repo/engine/testing';
import { projectPlannedEditIntents } from '../../src/interactions/projectPlannedEditIntents';
import type { CanvasStateProvider } from '../../src/types';

/** Apply semantic edits to a standalone graph through the canonical planner,
 * synchronously, as the product's workspace action applies them. */
export function applyEditIntentsToGraph(
  graph: SceneGraphLike,
  intents: readonly EditIntent[],
  pageId = 'page-1',
): void {
  const planned = planEditIntents(
    { graph, pageId, components: createTestComponentIndex(graph, pageId) },
    intents,
  );
  if (!planned.ok) throw new Error('edit intents rejected');
  const writable = graph as SceneGraph;
  for (const [id, components] of projectPlannedEditIntents(planned.plans))
    for (const [key, value] of Object.entries(components))
      writable.updateComponent(id, key as keyof NodeComponents, value as never);
}

/** Complete focused interaction fixtures with the canonical scene-read context. */
export function testCanvasStateProvider(
  graph: SceneGraphLike,
  state: object,
  pageId = 'page-1',
): CanvasStateProvider {
  return {
    isEditable: () => true,
    getActivePageId: () => pageId,
    getComponentIndex: () => createTestComponentIndex(graph, pageId),
    commitEditIntents: async (_label: string, intents: readonly EditIntent[]) =>
      applyEditIntentsToGraph(graph, intents, pageId),
    ...state,
  } as unknown as CanvasStateProvider;
}
