import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';

const { materializeSceneGeometry } = vi.hoisted(() => ({
  materializeSceneGeometry: vi.fn(),
}));
vi.mock('@repo/renderer', () => ({ materializeSceneGeometry }));

import { materializeTokenDrivenGeometry } from '@/features/editor/core/tokens/tokenGeometryPropagation';

describe('token geometry propagation classification', () => {
  beforeEach(() => materializeSceneGeometry.mockClear());

  it.each([
    { kind: 'transform', field: 'rotation' } as const,
    { kind: 'text', field: 'textCase' } as const,
    { kind: 'stroke', strokeKey: 'stroke', field: 'paint' } as const,
    { kind: 'stroke', strokeKey: 'stroke', field: 'opacity' } as const,
  ])('settles geometry for $kind.$field', (bindingTarget) => {
    const graph = createStandaloneSceneGraph();
    materializeTokenDrivenGeometry(graph, [
      {
        pageId: 'page',
        sceneTarget: { kind: 'node', nodeId: 'node' },
        bindingTarget,
      },
    ]);

    expect(materializeSceneGeometry).toHaveBeenCalledWith(graph, ['node']);
  });

  it('leaves instance occurrences to the component-aware wire projection', () => {
    const graph = createStandaloneSceneGraph();
    materializeTokenDrivenGeometry(graph, [
      {
        pageId: 'page',
        sceneTarget: {
          kind: 'instance-layer',
          instanceId: 'instance',
          layerPath: [],
        },
        bindingTarget: { kind: 'layout', field: 'gap' },
      },
    ]);

    expect(materializeSceneGeometry).not.toHaveBeenCalled();
  });

  it('settles an instance node that participates in a physical parent layout', () => {
    const graph = createStandaloneSceneGraph();
    materializeTokenDrivenGeometry(graph, [
      {
        pageId: 'page',
        sceneTarget: { kind: 'node', nodeId: 'instance' },
        bindingTarget: { kind: 'appearance-visibility' },
      },
    ]);

    expect(materializeSceneGeometry).toHaveBeenCalledWith(graph, ['instance']);
  });
});
