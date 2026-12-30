import { attachSelectionPruning } from '@/features/editor/core/workspace/selectionPruning';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTestComponentIndex, createTestNode } from '@repo/engine/testing';
import { nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  hasPendingSelectionInteraction,
  useSelectionStore,
} from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';

vi.mock(
  '@/features/editor/core/creation-property-memory/captureCurrentCreationProperties',
  () => ({ captureCurrentCreationProperties: () => {} }),
);
let detach = () => {};
const a = nodeSceneTarget('a'),
  b = nodeSceneTarget('b'),
  c = nodeSceneTarget('c');
function attach() {
  const graph = WorkspaceTesting.createStandaloneSceneGraph();
  for (const id of ['a', 'b', 'c'])
    graph.addNode({ ...createTestNode('rect'), id });
  return attachSceneGraph(graph);
}
beforeEach(() => {
  detach = attach();
  useSelectionStore.getState().clearSelection();
});
afterEach(() => {
  useSelectionStore.getState().clearSelection();
  detach();
});
const store = () => useSelectionStore.getState();
const preview = (...targets: (typeof a)[]) =>
  store().setSelection(targets, 'preview');

it('does not republish the same selection when hits reorder or a pure move begins and ends', () => {
  store().setSelection([a, b]);
  const selected = store().selection,
    listener = vi.fn();
  const unsubscribe = useSelectionStore.subscribe(listener);
  try {
    store().setSelection([b, a]);
    expect(store().selection).toBe(selected);
    expect(listener).not.toHaveBeenCalled();
    const finish = store().beginSelectionInteraction();
    finish(true);
    expect(listener).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});
it('keeps a reordered marquee preview through release without a new membership intent', () => {
  store().setSelection([a, b]);
  const version = store().selectionCommitVersion;
  const finish = store().beginSelectionInteraction();
  preview(b, a);
  const updated = store().selection;
  expect([...updated.targets.values()]).toEqual([b, a]);
  preview(b, a);
  expect(store().selection).toBe(updated);
  finish(true);
  expect(store().settledSelection).toBe(updated);
  expect(store().selectionCommitVersion).toBe(version);
});

it('retains the presented selection during a preview and publishes one terminal Layers intent', () => {
  for (const initial of [[], [c]]) {
    store().setSelection(initial);
    const held = store().settledSelection;
    expect(held).toBe(store().selection);
    const version = store().selectionCommitVersion;
    const finish = store().beginSelectionInteraction();
    preview(a);
    preview(a, b);
    // Canvas membership changes while panels retain the previous snapshot.
    expect([...store().selection.targets.values()]).toEqual([a, b]);
    expect(hasPendingSelectionInteraction()).toBe(true);
    expect(store().settledSelection).toBe(held);
    expect(store().selectionCommitVersion).toBe(version);
    finish(true);
    expect(store().settledSelection).toBe(store().selection);
    expect(store().selectionCommitVersion).toBe(version + 1);
    expect(hasPendingSelectionInteraction()).toBe(false);
    finish(true);
    expect(store().selectionCommitVersion).toBe(version + 1);
  }
});

it('presents the current selection on cancellation without letting late previews reveal Layers', () => {
  const version = store().selectionCommitVersion;
  const finish = store().beginSelectionInteraction();
  preview(a);
  finish(false);
  expect(hasPendingSelectionInteraction()).toBe(false);
  expect([...store().settledSelection.targets.values()]).toEqual([a]);
  expect(store().settledSelection).toBe(store().selection);
  expect(store().selectionCommitVersion).toBe(version);

  // The pending UI owner is gone, so a later preview is presented at once.
  preview(b);
  expect([...store().settledSelection.targets.values()]).toEqual([b]);
  expect(store().settledSelection).toBe(store().selection);
  expect(store().selectionCommitVersion).toBe(version);
  finish(true);
  expect(store().selectionCommitVersion).toBe(version);
});
it('explicit selection supersedes an old pointer owner with changed or identical membership', () => {
  const finish = store().beginSelectionInteraction();
  preview(a);
  store().setSelection([c]);
  const version = store().selectionCommitVersion;
  finish(true);
  expect(store().selectionCommitVersion).toBe(version);
  expect([...store().selection.targets.values()]).toEqual([c]);

  store().select(a);
  const unchanged = store().beginSelectionInteraction();
  expect(unchanged.isCurrent?.()).toBe(true);
  store().select(a);
  expect(unchanged.isCurrent?.()).toBe(false);
  unchanged(true);
  expect([...store().selection.targets.values()]).toEqual([a]);
});
it('a replaced gesture cannot finish the new gesture', () => {
  const oldFinish = store().beginSelectionInteraction();
  preview(a);
  const finish = store().beginSelectionInteraction();
  preview(b);
  const version = store().selectionCommitVersion;
  oldFinish(true);
  expect(store().selectionCommitVersion).toBe(version);
  finish(true);
  expect(store().selectionCommitVersion).toBe(version + 1);
});
it('completion in a different graph does not reveal even with identical node IDs', () => {
  const finish = store().beginSelectionInteraction();
  preview(a);
  detach();
  detach = attach();
  const version = store().selectionCommitVersion;
  finish(true);
  expect(store().selectionCommitVersion).toBe(version);
});
it('restoring the original selection after a failed gesture is not a new reveal', () => {
  store().setSelection([a]);
  const original = store().selection;
  const finish = store().beginSelectionInteraction();
  preview(b);
  preview(a);
  const version = store().selectionCommitVersion;
  finish(true);
  expect(store().selectionCommitVersion).toBe(version);
  expect([...store().selection.targets.values()]).toEqual([
    ...original.targets.values(),
  ]);
});
it('pruning a deleted member during a gesture keeps highlights live and waits for release to reveal', () => {
  const graph = useSceneStore.getState().graph!;
  const prune = attachSelectionPruning({
    pageId: 'page',
    sceneGraph: graph,
    components: createTestComponentIndex(graph, 'page'),
  });
  const version = store().selectionCommitVersion,
    finish = store().beginSelectionInteraction();
  try {
    preview(a, b);
    graph.removeNode('a');
    expect([...store().selection.targets.values()]).toEqual([b]);
    expect(store().selectionCommitVersion).toBe(version);
    finish(true);
    expect(store().selectionCommitVersion).toBe(version + 1);
  } finally {
    finish(false);
    prune();
  }
});

it('releases the pending UI owner as soon as its graph is detached', () => {
  const finish = store().beginSelectionInteraction();
  preview(a);
  expect(hasPendingSelectionInteraction()).toBe(true);
  detach();
  expect(hasPendingSelectionInteraction()).toBe(false);
  const version = store().selectionCommitVersion;
  finish(true);
  expect(store().selectionCommitVersion).toBe(version);
});
