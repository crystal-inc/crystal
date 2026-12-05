import { describe, expect, it, vi } from 'vitest';
import * as engineNodes from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import { nodeSceneTarget, resolveSceneTarget } from '@repo/engine/scene';
import { creationPropertyNodes } from '@/features/editor/core/creation-property-memory/currentCreationPropertyContext';
import {
  captureCreationPropertiesFromNodes,
  type CreationPropertyCaptureTarget,
} from '@/features/editor/core/creation-property-memory/captureCurrentCreationProperties';

type BaseNode = engineNodes.BaseNode;
type CreationPropertiesFor<Type extends engineNodes.NodeType> =
  engineNodes.CreationPropertiesFor<Type>;
type NodeType = engineNodes.NodeType;

function frame(id: string, width: number, height: number): BaseNode {
  return {
    ...createTestNode('frame', { transform: { width, height } }),
    id,
  };
}

function captureTarget(): {
  readonly port: CreationPropertyCaptureTarget;
  readonly capture: ReturnType<
    typeof vi.fn<
      <Type extends NodeType>(
        type: Type,
        value: CreationPropertiesFor<Type>,
      ) => boolean
    >
  >;
} {
  const capture = vi.fn<
    <Type extends NodeType>(
      type: Type,
      value: CreationPropertiesFor<Type>,
    ) => boolean
  >(() => true);
  return { port: { capture }, capture };
}

describe('captureCreationPropertiesFromNodes', () => {
  it('captures equal frame snapshots once and passes the whole selection to the text adapter', () => {
    const target = captureTarget();
    const text = vi.fn();
    const nodes = [
      frame('a', 240, 160),
      frame('b', 240, 160),
      createTestNode('rect'),
      createTestNode('text'),
    ];

    captureCreationPropertiesFromNodes(nodes, target.port, { text });

    expect(target.capture).toHaveBeenCalledExactlyOnceWith('frame', {
      width: 240,
      height: 160,
    });
    expect(text).toHaveBeenCalledExactlyOnceWith(nodes, target.port);
  });

  it('keeps frame memory when selected sizes differ or no frames are selected', () => {
    const target = captureTarget();
    const adapters = { text: vi.fn() };
    captureCreationPropertiesFromNodes(
      [frame('a', 240, 160), frame('b', 320, 160)],
      target.port,
      adapters,
    );
    expect(target.capture).not.toHaveBeenCalled();

    captureCreationPropertiesFromNodes(
      [createTestNode('rect')],
      target.port,
      adapters,
    );
    expect(target.capture).not.toHaveBeenCalled();
  });

  it('preserves frame memory when any configured snapshot rejects its node', () => {
    const target = captureTarget();
    const validSnapshot = engineNodes.snapshotCreationPropertiesForNode(
      frame('b', 240, 160),
    );
    const snapshot = vi
      .spyOn(engineNodes, 'snapshotCreationPropertiesForNode')
      .mockReturnValueOnce({ type: 'frame', properties: null })
      .mockReturnValueOnce(validSnapshot);

    try {
      captureCreationPropertiesFromNodes(
        [frame('a', 240, 160), frame('b', 240, 160)],
        target.port,
        { text: vi.fn() },
      );

      expect(target.capture).not.toHaveBeenCalledWith(
        'frame',
        expect.anything(),
      );
    } finally {
      snapshot.mockRestore();
    }
  });

  it('rejects an unconfigured external capture adapter', () => {
    const target = captureTarget();

    expect(() =>
      captureCreationPropertiesFromNodes(
        [createTestNode('text')],
        target.port,
        {},
      ),
    ).toThrow('Missing external creation-property capture adapter: text');
  });
});

describe('creationPropertyNodes', () => {
  it('reads concrete properties without resolving geometry, but keeps instance resolution', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createTestNode('rect'), id: 'rect' });
    const set = {
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createTestNode('frame', {
        componentVariant: { coordinates: {} },
        transform: { width: 240, height: 120 },
      }),
      id: 'variant',
    };
    const instance = {
      ...createTestNode('frame', {
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
        transform: { width: 100, height: 60 },
      }),
      id: 'instance',
    };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(instance);
    const components = createTestComponentIndex(graph, 'page');
    const context = {
      graph,
      resolution: { pageId: 'page', components },
      isTokenResolvable: () => false,
    };
    const getNode = vi.spyOn(graph, 'getNode');

    const ordinary = creationPropertyNodes([nodeSceneTarget('rect')], context);
    expect(ordinary).toHaveLength(1);
    expect(ordinary[0]?.id).toBe('rect');
    expect(getNode).toHaveBeenCalledTimes(1);

    getNode.mockRestore();
    const target = nodeSceneTarget('instance');
    const expected = resolveSceneTarget({
      pageId: 'page',
      graph,
      components,
      target,
    })?.node;
    expect(expected?.components.transform.width).toBe(240);
    expect(graph.getNode('instance')?.components.transform.width).toBe(100);
    expect(creationPropertyNodes([target], context)).toEqual(
      expected ? [expected] : [],
    );
  });
});
