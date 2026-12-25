import { useMemo, useSyncExternalStore } from 'react';
import type { SceneGraph } from '@repo/engine/scene';
import { createCachedSnapshotSource } from '@repo/shared';
import {
  listPrototypeScreens,
  type PrototypeScreen,
} from '@/features/editor/core/operations/prototype/prototypeScreens';
import { prototypeOf } from '@/features/editor/core/prototype/prototypeTypes';

/** A page's screen, and the name of the flow it starts, if any. */
export interface PrototypePageScreen extends PrototypeScreen {
  readonly flowName: string | null;
}

const NO_SCREENS: readonly PrototypePageScreen[] = [];

/**
 * The page's screens in page order, re-read on every graph batch but a new
 * list only when a screen or a flow start changed: an edit inside a screen
 * costs one pass over the roots, not a render of the reader.
 */
export function usePrototypeScreens(
  graph: SceneGraph | null,
): readonly PrototypePageScreen[] {
  const source = useMemo(
    () =>
      createCachedSnapshotSource<readonly PrototypePageScreen[]>({
        // Owner: this graph subscription; one entry per screen of the page.
        fallback: NO_SCREENS,
        equal: (previous, next) =>
          previous.length === next.length &&
          previous.every((screen, index) => {
            const other = next[index]!;
            return (
              screen.id === other.id &&
              screen.name === other.name &&
              screen.flowName === other.flowName
            );
          }),
        subscribe: (notify) => graph?.subscribeAll(notify) ?? (() => {}),
        read: () =>
          graph
            ? listPrototypeScreens(graph).map((screen) => ({
                ...screen,
                flowName:
                  prototypeOf(graph.getNode(screen.id))?.flowStart?.name ??
                  null,
              }))
            : NO_SCREENS,
      }),
    [graph],
  );
  return useSyncExternalStore(
    source.subscribe,
    source.getSnapshot,
    source.getSnapshot,
  );
}
