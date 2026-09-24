import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SceneGraph } from '@repo/workspace';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';

function graph(version: number) {
  const unsubscribe = vi.fn();
  const value = {
    getVersion: () => version,
    getStructuralVersion: () => version + 10,
    subscribeAll: vi.fn(() => unsubscribe),
  } as unknown as SceneGraph;
  return { value, unsubscribe };
}

afterEach(() => {
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('attachSceneGraph lifecycle', () => {
  it('releases the graph after the editor detaches', () => {
    const first = graph(1);
    const detach = attachSceneGraph(first.value);
    expect(useSceneStore.getState().graph).toBe(first.value);

    detach();

    expect(first.unsubscribe).toHaveBeenCalledOnce();
    expect(useSceneStore.getState().graph).toBeNull();
    expect(useSceneStore.getState().version).toBe(0);
    expect(useSceneStore.getState().structuralVersion).toBe(0);
  });

  it('keeps a shared graph when an older attachment detaches late', () => {
    const shared = graph(3);
    const detachFirst = attachSceneGraph(shared.value);
    const detachSecond = attachSceneGraph(shared.value);

    detachFirst();
    expect(useSceneStore.getState().graph).toBe(shared.value);
    expect(useSceneStore.getState().version).toBe(3);

    detachSecond();
    expect(useSceneStore.getState().graph).toBeNull();
  });

  it('does not clear a newer graph when an old owner detaches late', () => {
    const first = graph(1);
    const second = graph(2);
    const detachFirst = attachSceneGraph(first.value);
    const detachSecond = attachSceneGraph(second.value);

    detachFirst();
    expect(useSceneStore.getState().graph).toBe(second.value);
    expect(useSceneStore.getState().version).toBe(2);

    detachSecond();
    expect(useSceneStore.getState().graph).toBeNull();
  });
});
