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
  type ExternalCreationPropertyCaptureAdapters,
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
  it('captures one frame snapshot', () => {
    const target = captureTarget();

    captureCreationPropertiesFromNodes(
      [frame('a', 240, 160)],
      target.port,
      { text: vi.fn() },
    );

    expect(target.capture).toHaveBeenCalledWith('frame', {
      width: 240,
      height: 160,
    });
  });

  it('captures equal frame multi-selection once', () => {
    const target = captureTarget();

    captureCreationPropertiesFromNodes(
      [frame('a', 240, 160), frame('b', 240, 160)],
      target.port,
      { text: vi.fn() },
    );

    expect(target.capture).toHaveBeenCalledOnce();
    expect(target.capture).toHaveBeenCalledWith('frame', {
      width: 240,
      height: 160,
    });
  });

  it('preserves frame memory for mixed sizes', () => {
    const target = captureTarget();

    captureCreationPropertiesFromNodes(
      [frame('a', 240, 160), frame('b', 320, 160)],
      target.port,
      { text: vi.fn() },
    );

    expect(target.capture).not.toHaveBeenCalledWith(
      'frame',
      expect.anything(),
    );
  });

  it('preserves frame memory when any configured snapshot rejects its node', () => {
    const target = captureTarget();
    const validSnapshot = engineNodes.snapshotCreationPropertiesForNode(
      frame('b', 240, 160),
    );
    vi.spyOn(engineNodes, 'snapshotCreationPropertiesForNode')
      .mockReturnValueOnce({ type: 'frame', properties: null })
      .mockReturnValueOnce(validSnapshot);

    captureCreationPropertiesFromNodes(
      [frame('a', 240, 160), frame('b', 240, 160)],
      target.port,
      { text: vi.fn() },
    );

    expect(target.capture).not.toHaveBeenCalledWith(
      'frame',
      expect.anything(),
    );
  });

  it('ignores non-frame nodes while resolving frame candidates', () => {
    const target = captureTarget();

    captureCreationPropertiesFromNodes(
      [frame('a', 240, 160), createTestNode('rect')],
      target.port,
      { text: vi.fn() },
    );

    expect(target.capture).toHaveBeenCalledWith('frame', {
      width: 240,
      height: 160,
    });
  });

  it('preserves frame memory for a selection without frames', () => {
    const target = captureTarget();

    captureCreationPropertiesFromNodes(
      [createTestNode('rect')],
      target.port,
      { text: vi.fn() },
    );

    expect(target.capture).not.toHaveBeenCalledWith(
      'frame',
      expect.anything(),
    );
  });

  it('routes all current nodes to the external text adapter once', () => {
    const target = captureTarget();
    const nodes = [frame('a', 240, 160), createTestNode('text')];
    const text = vi.fn();
    const adapters: ExternalCreationPropertyCaptureAdapters = { text };

    captureCreationPropertiesFromNodes(nodes, target.port, adapters);

    expect(text).toHaveBeenCalledOnce();
    expect(text).toHaveBeenCalledWith(nodes, target.port);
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
