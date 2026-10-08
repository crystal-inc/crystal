import { afterEach, describe, expect, it } from 'vitest';
import { hasComponent } from '@repo/engine/nodes';
import { componentLayerId, type SceneGraph } from '@repo/engine/scene';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { detachInstanceFromSelection } from '@/features/editor/core/operations/interactive/detachInstanceFromSelection';
import { sceneWithTwoInstances } from '../../../../_instanceScene';
import { nodeSceneTargets } from '@repo/engine/scene';

/**
 * The keyboard entry point for detaching. It reads the selection itself, so the
 * assertions are about what a SELECTION does to the graph: a whole selection
 * detaches as one gesture, or none of it does.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  // A leaked current-doc registration would poison the next test.
  for (const fn of cleanups.splice(0)) fn();
  useSelectionStore.getState().clearSelection();
  clearAllToasts();
});

async function scene() {
  const built = await sceneWithTwoInstances();
  cleanups.push(built.cleanup);
  return built;
}

const isInstance = (graph: SceneGraph, id: string) =>
  hasComponent(graph.getNode(id)!, 'instance');

describe('detachInstanceFromSelection', () => {
  it('does not partially detach a root instance in a mixed exact selection', async () => {
    const { graph, instanceA, instanceB } = await scene();
    useSelectionStore.getState().setSelection([
      { kind: 'node', nodeId: instanceA },
      {
        kind: 'instance-layer',
        instanceId: instanceB,
        layerPath: [componentLayerId('logical-child')],
      },
    ]);

    await detachInstanceFromSelection();

    expect(isInstance(graph, instanceA)).toBe(true);
    expect(isInstance(graph, instanceB)).toBe(true);
  });

  it('detaches every selected instance and ignores the rest', async () => {
    const { doc, graph, instanceA, instanceB, plainFrame } = await scene();
    // Two instances of two DIFFERENT components, plus a node that is not one:
    // the loop over N is the only reason this module exists rather than the
    // single-instance op the panel button calls.
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets([instanceA, plainFrame, instanceB]));
    const before = doc.undo.undoStackLength;

    await detachInstanceFromSelection();

    expect(isInstance(graph, instanceA)).toBe(false);
    expect(isInstance(graph, instanceB)).toBe(false);
    // One gesture, one entry — not one per instance.
    expect(doc.undo.undoStackLength).toBe(before + 1);
    // The frame was in the same selection: a non-instance is skipped, not an
    // error that would have stopped the instances beside it — and detaching is
    // not something that can be done TO it, so it gains no cloned children.
    expect(graph.getNode(plainFrame)).toBeDefined();
    expect(graph.getChildIds(plainFrame)).toEqual([]);
    expect(getToastsSnapshot()).toEqual([]);
  });

  it('brings the whole selection back with one undo', async () => {
    const { doc, graph, instanceA, instanceB } = await scene();
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets([instanceA, instanceB]));

    await detachInstanceFromSelection();
    doc.undo.undo();

    expect(isInstance(graph, instanceA)).toBe(true);
    expect(isInstance(graph, instanceB)).toBe(true);
  });

  it('detaches nothing when one instance in the selection cannot be detached', async () => {
    // Half a detached selection is the failure mode a per-instance transaction
    // would produce: the first instance gone, the rest still linked, and no
    // single undo that puts it back.
    const { doc, graph, instanceA, instanceB } = await scene();
    const brokenVariantId =
      graph.getNode(instanceB)!.components.instance!.variantId;
    graph.removeNode(brokenVariantId);
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets([instanceA, instanceB]));
    const before = doc.undo.undoStackLength;

    await detachInstanceFromSelection();

    expect(isInstance(graph, instanceA)).toBe(true);
    expect(isInstance(graph, instanceB)).toBe(true);
    expect(doc.undo.undoStackLength).toBe(before);
    // And the user is told, because nothing on screen moved to tell them.
    expect(getToastsSnapshot().map((t) => t.severity)).toEqual(['error']);
  });

  it('does nothing and says nothing with an empty selection', async () => {
    const { doc } = await scene();
    useSelectionStore.getState().setSelection([]);
    const before = doc.undo.undoStackLength;

    await detachInstanceFromSelection();

    // An empty step in the history is worse than no action at all — and an
    // empty selection is not a failure to report either.
    expect(doc.undo.undoStackLength).toBe(before);
    expect(getToastsSnapshot()).toEqual([]);
  });

  it('says so when there is no scene graph left to read', async () => {
    // The graph is read before the per-instance loop, so a page torn down
    // mid-gesture takes this path. The shortcut dispatcher does not await, so
    // a throw here would be an unhandled rejection and a silent no-op.
    const { instanceA } = await scene();
    useSelectionStore.getState().setSelection(nodeSceneTargets([instanceA]));
    useSceneStore.setState({ graph: null } as never);

    await detachInstanceFromSelection();

    expect(getToastsSnapshot().map((t) => t.severity)).toEqual(['error']);
  });

  it('leaves the other instances of the same component alone', async () => {
    // Detaching is per-node: the siblings that still point at the component
    // must keep pointing at it.
    const { graph, instanceA, cleanInstance } = await scene();
    useSelectionStore.getState().setSelection(nodeSceneTargets([instanceA]));

    await detachInstanceFromSelection();

    expect(isInstance(graph, cleanInstance)).toBe(true);
  });
});
