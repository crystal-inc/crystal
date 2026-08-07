import { afterEach, describe, expect, it } from 'vitest';
import { hasComponent } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { detachInstanceFromSelection } from '@/features/editor/core/operations/interactive/detachInstanceFromSelection';
import { sceneWithTwoInstances } from '../component-nodes/_instanceScene';

/**
 * The keyboard entry point for detaching. It reads the selection itself, so the
 * assertions are about what a SELECTION does to the graph — a mixed selection
 * must detach the instances in it and leave everything else untouched.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  // A leaked current-doc registration would poison the next test.
  for (const fn of cleanups.splice(0)) fn();
  useSelectionStore.getState().clearSelection();
});

async function scene() {
  const built = await sceneWithTwoInstances();
  cleanups.push(built.cleanup);
  return built;
}

describe('detachInstanceFromSelection', () => {
  it('detaches every selected instance and ignores the rest', async () => {
    const { graph, instanceA, plainFrame } = await scene();
    useSelectionStore.getState().setSelection([instanceA, plainFrame]);

    await detachInstanceFromSelection();

    expect(hasComponent(graph.getNode(instanceA)!, 'instance')).toBe(false);
    // The plain frame was in the same selection: a non-instance is skipped, not
    // removed and not mistaken for one.
    expect(graph.getNode(plainFrame)).toBeDefined();
    expect(hasComponent(graph.getNode(plainFrame)!, 'instance')).toBe(false);
  });

  it('does nothing with an empty selection', async () => {
    const { doc } = await scene();
    useSelectionStore.getState().setSelection([]);
    const before = doc.undo.undoStackLength;

    await detachInstanceFromSelection();

    // An empty step in the history is worse than no action at all.
    expect(doc.undo.undoStackLength).toBe(before);
  });

  it('leaves the other instances of the same component alone', async () => {
    // Detaching is per-node: the siblings that still point at the component
    // must keep pointing at it.
    const { graph, instanceA, cleanInstance } = await scene();
    useSelectionStore.getState().setSelection([instanceA]);

    await detachInstanceFromSelection();

    expect(hasComponent(graph.getNode(cleanInstance)!, 'instance')).toBe(true);
  });
});
