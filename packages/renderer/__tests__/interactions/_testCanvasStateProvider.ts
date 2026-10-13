import type { SceneGraphLike } from '@repo/engine/scene';
import { createTestComponentIndex } from '@repo/engine/testing';
import type { CanvasStateProvider } from '../../src/types';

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
    ...state,
  } as unknown as CanvasStateProvider;
}
