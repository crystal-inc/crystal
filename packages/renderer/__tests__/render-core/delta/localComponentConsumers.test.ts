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
  let publish: ((change: ComponentIndexChange) => void) | undefined;
  const components: ComponentIndexReader & ComponentIndexChangeSource = {
    ...index,
    subscribeComponentIndex: (listener) => {
      publish = listener;
      return () => {
        publish = undefined;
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
    publish: (change: ComponentIndexChange) => publish!(change),
  };
}

describe('a component source changing on its own page', () => {
  it('wakes exactly its instances, never a whole-scene resync', () => {
    const { graph, instanceIds, components, setId, publish } = design();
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
      publish({
        pageId: 'page',
        nodeIds: new Set([setId]),
        componentSetIds: new Set([setId]),
      });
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
      publish({
        pageId: 'page',
        nodeIds: new Set([setId]),
        componentSetIds: new Set([setId]),
      });
      expect(local).toHaveBeenCalledTimes(2);
    } finally {
      serializer.dispose();
    }
  });

  it('falls back to the resync when the host has no targeted wake', () => {
    const { graph, components, setId, publish } = design();
    const foreign = vi.fn();
    const serializer = new DeltaSerializerV2(
      graph,
      new LocalScene(graph),
      { pageId: 'page', components },
      foreign,
    );
    try {
      serializer.serializeBulk();
      publish({
        pageId: 'page',
        nodeIds: new Set([setId]),
        componentSetIds: new Set([setId]),
      });
      expect(foreign).toHaveBeenCalledTimes(1);
    } finally {
      serializer.dispose();
    }
  });
});
