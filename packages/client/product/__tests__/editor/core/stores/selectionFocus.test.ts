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

it('reordering identical bulk hits does not republish the selection', () => {
  store().setSelection([a, b]);
  const selected = store().selection,
    listener = vi.fn();
  const unsubscribe = useSelectionStore.subscribe(listener);
  try {
    store().setSelection([b, a]);
    expect(store().selection).toBe(selected);
    expect(listener).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});
it('publishes one terminal Layers intent while preview membership stays live', () => {
  const version = store().selectionCommitVersion,
    finish = store().beginSelectionInteraction();
  preview(a);
  preview(a, b);
  expect(store().selection.targets.size).toBe(2);
  expect(store().selectionCommitVersion).toBe(version);
  finish(true);
  expect(store().selectionCommitVersion).toBe(version + 1);
  finish(true);
  expect(store().selectionCommitVersion).toBe(version + 1);
});
it('holds the selection panels present while a pointer interaction is pending', () => {
  store().setSelection([c]);
  const held = store().settledSelection;
  expect(held).toBe(store().selection);
  const finish = store().beginSelectionInteraction();
  preview(a);
  preview(a, b);
  // The canvas reads the live selection; a panel still reads the held one.
  expect(store().selection.targets.size).toBe(2);
  expect(store().settledSelection).toBe(held);
  finish(true);
  expect(store().settledSelection).toBe(store().selection);
});
it('catches the presented selection up when the interaction is cancelled', () => {
  const finish = store().beginSelectionInteraction();
  preview(a);
  finish(false);
  expect(store().settledSelection).toBe(store().selection);
  // No interaction pending: a preview write is presented at once.
  preview(b);
  expect(store().settledSelection).toBe(store().selection);
});
it('cancelled and late preview writes never reveal Layers', () => {
  const version = store().selectionCommitVersion,
    finish = store().beginSelectionInteraction();
  preview(a);
  finish(false);
  preview(b);
  finish(true);
  expect(store().selectionCommitVersion).toBe(version);
});
it('a row or keyboard selection supersedes a pending pointer reveal', () => {
  const finish = store().beginSelectionInteraction();
  preview(a);
  store().setSelection([c]);
  const version = store().selectionCommitVersion;
  finish(true);
  expect(store().selectionCommitVersion).toBe(version);
  expect([...store().selection.targets.values()]).toEqual([c]);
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
it('starting and ending a pure move do not publish selection metadata', () => {
  store().setSelection([a, b]);
  const listener = vi.fn(),
    unsubscribe = useSelectionStore.subscribe(listener);
  try {
    const finish = store().beginSelectionInteraction();
    finish(true);
    expect(listener).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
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

it('retires pointer ownership on an explicit selection, even when membership is unchanged', () => {
  const selection = useSelectionStore.getState();
  selection.select(a);
  const owner = selection.beginSelectionInteraction();
  expect(owner.isCurrent?.()).toBe(true);
  selection.select(a);
  expect(owner.isCurrent?.()).toBe(false);
  owner(true);
  expect([...useSelectionStore.getState().selection.targets.values()]).toEqual([
    a,
  ]);
});
