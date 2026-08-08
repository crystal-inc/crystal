import { afterEach, describe, expect, it, vi } from 'vitest';
import { listInstanceOverrides } from '@repo/engine/scene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import {
  resetInstance,
  resetInstanceOverrides,
} from '@/features/editor/core/operations/component-nodes/resetInstance';
import { sceneWithTwoInstances } from '../../../../_instanceScene';

/**
 * Integration tests for the two reset operations. Each boots a fresh in-memory
 * `WorkspaceDoc`, attaches the scene store shim, and asserts against the GRAPH
 * plus the undo stack — engine truth, not spies.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  // A leaked current-doc registration would poison the next test.
  for (const fn of cleanups.splice(0)) fn();
});

async function scene() {
  const built = await sceneWithTwoInstances();
  cleanups.push(built.cleanup);
  return built;
}

describe('resetInstance', () => {
  it('resets every change on every selected instance in one undo entry', async () => {
    const { doc, graph, instanceA, instanceB } = await scene();
    const before = doc.undo.undoStackLength;

    await resetInstance({ instanceIds: [instanceA, instanceB] });

    expect(doc.undo.undoStackLength).toBe(before + 1);
    expect(listInstanceOverrides(graph, graph.getNode(instanceA)!)).toEqual([]);
    expect(listInstanceOverrides(graph, graph.getNode(instanceB)!)).toEqual([]);
  });

  it('brings all of them back with one undo', async () => {
    const { doc, graph, instanceA, instanceB } = await scene();

    await resetInstance({ instanceIds: [instanceA, instanceB] });
    doc.undo.undo();

    expect(listInstanceOverrides(graph, graph.getNode(instanceA)!)).not.toEqual([]);
    expect(listInstanceOverrides(graph, graph.getNode(instanceB)!)).not.toEqual([]);
  });

  it('writes no undo entry when there is nothing to reset', async () => {
    // An empty step in the history is worse than no action at all.
    const { doc, cleanInstance } = await scene();
    const before = doc.undo.undoStackLength;

    await resetInstance({ instanceIds: [cleanInstance] });

    expect(doc.undo.undoStackLength).toBe(before);
  });

  it('REPORTS a failed write instead of rejecting', async () => {
    // The declared return type is the contract every caller is written to: the
    // menu fires these actions without awaiting them, so a rejection is an
    // unhandled promise and a user who is told nothing.
    const { doc, graph, instanceA } = await scene();
    const write = vi
      .spyOn(graph, 'removeComponentPropertyValue')
      .mockImplementation(() => {
        throw new Error('boom');
      });
    const before = doc.undo.undoStackLength;

    const result = await resetInstance({ instanceIds: [instanceA] });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('reset-instance-failed');
    // Rolled back, so nothing half-reset survives and no entry is left behind.
    expect(doc.undo.undoStackLength).toBe(before);
    write.mockRestore();
    expect(listInstanceOverrides(graph, graph.getNode(instanceA)!)).not.toEqual([]);
  });

  it('REPORTS a missing scene graph instead of throwing out of the operation', async () => {
    // The graph is read before any guard runs, so this is the path a page
    // teardown mid-gesture takes.
    const { instanceA } = await scene();
    useSceneStore.setState({ graph: null } as never);

    const result = await resetInstance({ instanceIds: [instanceA] });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('reset-instance-failed');
  });

  it('skips nodes in the selection that are not instances', async () => {
    const { graph, instanceA, plainFrame } = await scene();

    const result = await resetInstance({ instanceIds: [plainFrame, instanceA] });

    expect(result.ok).toBe(true);
    // Skipping the frame must not stop the instance beside it being reset —
    // `ok` alone is also what an operation that skipped everything reports.
    expect(listInstanceOverrides(graph, graph.getNode(instanceA)!)).toEqual([]);
  });
});

describe('resetInstanceOverrides', () => {
  it('applies a descriptor only where it applies', async () => {
    // A selection can mix components: one instance's property def is a word the
    // other has never heard. Both instances DO override a property named
    // "Label", so only the def id tells the two apart.
    const { graph, instanceA, instanceB, cardPropertyId, badgePropertyId } = await scene();

    await resetInstanceOverrides({
      instanceIds: [instanceA, instanceB],
      overrides: [{ kind: 'property', defId: cardPropertyId, label: 'Label' }],
    });

    expect(graph.getNode(instanceA)!.components.componentProperties?.values ?? {}).toEqual({});
    // Same kind, same label, different def — matching on `kind` alone would
    // have cleared this too.
    expect(graph.getNode(instanceB)!.components.componentProperties?.values ?? {}).toEqual({
      [badgePropertyId]: 'Sale',
    });
    // And a property descriptor reaches no other mechanism.
    expect(graph.getNode(instanceB)!.components.transform.width).toBe(500);
  });
});
