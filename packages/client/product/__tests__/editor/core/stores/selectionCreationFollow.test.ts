import { describe, expect, it, vi } from 'vitest';
import type { SceneTarget } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { captureCreationProperties } from '@/features/editor/core/creation-property-memory/captureCurrentCreationProperties';
import { createSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneStore } from '@/features/editor/core/stores/scene';

function setup() {
  const graph = createStandaloneSceneGraph();
  for (const id of ['a', 'b', 'elsewhere'])
    graph.addNode({ ...createTestNode('frame'), id });
  const scene = createSceneStore();
  scene.setState({ graph, attachmentToken: Symbol('test') });
  const context = {
    graph,
    resolution: null,
    isTokenResolvable: () => false,
  };
  const capture = vi.fn((targets: Iterable<SceneTarget>) =>
    captureCreationProperties(targets, context),
  );
  const store = createSelectionStore(() => graph, capture, scene);
  return { graph, store, capture };
}

const targets = (...ids: string[]) =>
  ids.map((nodeId) => ({ kind: 'node', nodeId }) as const);

describe('creation defaults following an unchanged selection', () => {
  it('capture again only when a member changed, not on edits elsewhere', () => {
    const { graph, store, capture } = setup();
    store.getState().setSelection(targets('a', 'b'), 'preview');
    expect(capture).toHaveBeenCalledOnce();

    // Nothing changed: no capture, however often the gesture asks.
    for (let i = 0; i < 5; i += 1) store.getState().followCreationProperties();
    expect(capture).toHaveBeenCalledOnce();

    // An agent or peer writing elsewhere does not touch the members.
    for (let i = 0; i < 5; i += 1) {
      graph.updateComponent('elsewhere', 'transform', { width: 100 + i });
      store.getState().followCreationProperties();
    }
    expect(capture).toHaveBeenCalledOnce();

    // A member edit is followed, once.
    graph.updateComponent('b', 'transform', { width: 240 });
    store.getState().followCreationProperties();
    store.getState().followCreationProperties();
    expect(capture).toHaveBeenCalledTimes(2);
    expect([...capture.mock.calls[1]![0]]).toEqual(targets('a', 'b'));
    graph.destroy();
  });

  it('captures a selection no action captured', () => {
    const { store, capture } = setup();
    store.getState().restoreSelection({ targets: targets('a') });
    store.getState().followCreationProperties();
    expect(capture).toHaveBeenCalledOnce();
    store.getState().followCreationProperties();
    expect(capture).toHaveBeenCalledOnce();
  });
});
