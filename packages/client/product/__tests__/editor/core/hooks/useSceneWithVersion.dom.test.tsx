import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import {
  useSceneWithStructure,
  useSceneWithVersion,
} from '@/features/editor/core/hooks/useScene';

const frame = (id: string) => ({
  ...createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  }),
  id,
  name: id,
});

let detach: (() => void) | undefined;
afterEach(() => detach?.());

// The store's getters are stable references over a mutable graph. A caller that
// memoizes a read on them (the React Compiler keys every cached read on the
// function it called) would keep the scene it first saw, so the revision-bound
// hooks hand out reads whose identity follows the revision.
describe('revision-bound scene reads', () => {
  it('re-binds the reads when the scene changes, and they answer the current scene', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(frame('card'));
    graph.addNode(frame('set'));
    detach = attachSceneGraph(graph);
    const { result } = renderHook(() => useSceneWithVersion());
    const before = result.current.getParent;
    expect(before('card')).toBeNull();

    act(() => graph.moveNode('card', 'set'));

    expect(result.current.getParent).not.toBe(before);
    expect(result.current.getParent('card')?.id).toBe('set');
  });

  it('keeps the reads while the scene is unchanged', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(frame('card'));
    detach = attachSceneGraph(graph);
    const { result, rerender } = renderHook(() => useSceneWithVersion());
    const before = result.current.getNode;
    rerender();
    expect(result.current.getNode).toBe(before);
  });

  it('binds structure-only reads to the structural revision', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(frame('card'));
    detach = attachSceneGraph(graph);
    const { result } = renderHook(() => useSceneWithStructure());
    const before = result.current.getRootIds;

    act(() => graph.addNode(frame('other')));

    expect(result.current.getRootIds).not.toBe(before);
    expect(result.current.getRootIds()).toContain('other');
  });
});
