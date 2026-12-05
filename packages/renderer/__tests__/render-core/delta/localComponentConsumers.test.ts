import { describe, expect, it, vi } from 'vitest';
import { createTestComponentIndex } from '@repo/engine/testing';
import {
  LocalScene,
  type ComponentIndexChange,
  type ComponentIndexChangeSource,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { cardDesign } from './_instanceTextDesign';

/** A same-page component index whose changes the test publishes. */
function design() {
  const { graph, instanceIds } = cardDesign(8);
  const index = createTestComponentIndex(graph);
  const listeners = new Set<(change: ComponentIndexChange) => void>();
  const components: ComponentIndexReader & ComponentIndexChangeSource = {
    ...index,
    subscribeComponentIndex: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const setId = graph
    .getRootIds()
    .find((id) => graph.getNode(id)?.components.componentSet)!;
  return {
    graph,
    instanceIds,
    components,
    setId,
    publish: (change: ComponentIndexChange) => {
      for (const listener of listeners) listener(change);
    },
    listenerCount: () => listeners.size,
  };
}

describe('a component source changing on its own page', () => {
  it('wakes exactly its instances or falls back for a fresh host without a targeted wake', () => {
    const { graph, instanceIds, components, setId, publish, listenerCount } =
      design();
    const changeSource = () =>
      publish({
        pageId: 'page',
        nodeIds: new Set([setId]),
        componentSetIds: new Set([setId]),
      });
    try {
      const foreign = vi.fn();
      const local = vi.fn();
      const serializer = new DeltaSerializerV2(
        graph,
        new LocalScene(graph),
        { pageId: 'page', components },
        foreign,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        local,
      );
      try {
        serializer.serializeBulk();
        changeSource();
        expect(foreign).not.toHaveBeenCalled();
        expect(local).toHaveBeenCalledTimes(1);
        expect([...local.mock.calls[0]![0]].sort()).toEqual(
          [...instanceIds].sort(),
        );
        // The next incremental delta re-encodes them without being told again.
        const delta = serializer.serializeIncremental(new Set());
        expect(new DataView(delta).getUint32(6, true)).toBeGreaterThanOrEqual(
          instanceIds.length,
        );
        // Once delivered, a later change wakes them again.
        changeSource();
        expect(local).toHaveBeenCalledTimes(2);
      } finally {
        serializer.dispose();
      }
      expect(listenerCount()).toBe(0);

      const resync = vi.fn();
      const fallback = new DeltaSerializerV2(
        graph,
        new LocalScene(graph),
        { pageId: 'page', components },
        resync,
      );
      try {
        fallback.serializeBulk();
        expect(resync).not.toHaveBeenCalled();
        changeSource();
        expect(resync).toHaveBeenCalledTimes(1);
        expect(local).toHaveBeenCalledTimes(2);
      } finally {
        fallback.dispose();
      }
      expect(listenerCount()).toBe(0);
    } finally {
      graph.destroy();
    }
  });
});
