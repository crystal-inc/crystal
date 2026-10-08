import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  sceneTargetKey,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import { createDefaultFill, createDefaultStroke } from '@repo/paint';
import { useFill } from '@/features/editor/ui/properties/hooks/useFill';
import { useStroke } from '@/features/editor/ui/properties/hooks/useStroke';

const fixture = vi.hoisted(() => ({ current: {} as unknown }));
vi.mock('@/features/editor/ui/properties/hooks/useInstanceCollections', () => ({
  useInstanceCollections: () => fixture.current,
}));
vi.mock('@/features/editor/ui/properties/hooks/useEditSelection', () => ({
  useEditSelection: () => () => {},
}));

it.each(['fill', 'stroke'] as const)(
  '%s stops at the first mixed value and still detects a differing final target',
  (kind) => {
    const targets: ResolvedSceneTarget[] = Array.from(
      { length: 10_000 },
      () => {
        const node = createNode('rect');
        return {
          target: nodeSceneTarget(node.id),
          node,
          sourceNode: node,
          rootInstance: undefined,
          layerPath: [],
          parentTarget: null,
          clipChain: [],
          worldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
        };
      },
    );
    const item = kind === 'fill' ? createDefaultFill() : createDefaultStroke();
    const changed = { ...item, opacity: 0.2 };
    const rows = new Map(
      targets.map(({ target }) => [sceneTargetKey(target), [item]]),
    );
    const get = vi.spyOn(rows, 'get');
    fixture.current = {
      nodes: targets.map(({ node }) => node),
      itemsByTarget: rows,
      itemId: () => undefined,
      collapseId: () => 'unused',
    };
    const useCollection = kind === 'fill' ? useFill : useStroke;
    const useSubject = () => useCollection(targets);
    rows.set(sceneTargetKey(targets[1]!.target), [changed]);
    const mounted = renderHook(useSubject);
    try {
      expect(mounted.result.current.mixed).toBe(true);
      expect(get).toHaveBeenCalledTimes(kind === 'fill' ? 2 : 3);
      mounted.unmount();
      rows.set(sceneTargetKey(targets[1]!.target), [item]);
      get.mockClear();
      const homogeneous = renderHook(useSubject);
      try {
        expect(homogeneous.result.current.mixed).toBe(false);
        expect(get).toHaveBeenCalledTimes(
          targets.length + (kind === 'stroke' ? 1 : 0),
        );
      } finally {
        homogeneous.unmount();
      }
      rows.set(sceneTargetKey(targets.at(-1)!.target), [changed]);
      get.mockClear();
      const lastDifferent = renderHook(useSubject);
      try {
        expect(lastDifferent.result.current.mixed).toBe(true);
        expect(get).toHaveBeenCalledTimes(
          targets.length + (kind === 'stroke' ? 1 : 0),
        );
      } finally {
        lastDifferent.unmount();
      }
    } finally {
      mounted.unmount();
    }
  },
);
