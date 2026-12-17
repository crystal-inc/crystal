import { useMemo, useSyncExternalStore } from 'react';
import type { SceneGraph } from '@repo/engine/scene';
import {
  collectPrototypeConnections,
  type PrototypeCanvasMarks,
} from '@/features/editor/core/prototype/collectPrototypeConnections';
import { prototypeConnectionIndex } from '@/features/editor/core/prototype/prototypeConnectionIndex';

const NO_MARKS: PrototypeCanvasMarks = { connections: [], flowStarts: [] };
const NO_SNAPSHOT = { revision: 0, sourceIds: [] as readonly string[] };
const noSubscription = () => () => {};

/**
 * The prototype connections and flow starts of a page, in world space. It
 * re-reads only when a prototype-bearing node, a target screen or an ancestor
 * of one changes — never for an edit elsewhere on the page.
 */
export function usePrototypeCanvasMarks(
  graph: SceneGraph | null,
): PrototypeCanvasMarks {
  const index = graph ? prototypeConnectionIndex(graph) : null;
  const snapshot = useSyncExternalStore(
    index ? index.subscribe : noSubscription,
    index ? index.getSnapshot : () => NO_SNAPSHOT,
  );
  return useMemo(
    () =>
      graph ? collectPrototypeConnections(graph, snapshot.sourceIds) : NO_MARKS,
    // `snapshot` changes identity with every relevant batch.
    [graph, snapshot],
  );
}
