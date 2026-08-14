import { describe, expect, it, vi } from 'vitest';
import * as engineNodes from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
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
