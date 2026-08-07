import { afterEach, describe, expect, it } from 'vitest';
import { instanceOverrides } from '@repo/engine/scene';
import {
  resetInstance,
  resetInstanceOverride,
} from '@/features/editor/core/operations/component-nodes/resetInstance';
import { sceneWithTwoInstances } from './_instanceScene';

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
    expect(instanceOverrides(graph, graph.getNode(instanceA)!)).toEqual([]);
    expect(instanceOverrides(graph, graph.getNode(instanceB)!)).toEqual([]);
  });

  it('brings all of them back with one undo', async () => {
    const { doc, graph, instanceA, instanceB } = await scene();

    await resetInstance({ instanceIds: [instanceA, instanceB] });
    doc.undo.undo();

    expect(instanceOverrides(graph, graph.getNode(instanceA)!)).not.toEqual([]);
    expect(instanceOverrides(graph, graph.getNode(instanceB)!)).not.toEqual([]);
  });

  it('writes no undo entry when there is nothing to reset', async () => {
    // An empty step in the history is worse than no action at all.
    const { doc, cleanInstance } = await scene();
    const before = doc.undo.undoStackLength;

    await resetInstance({ instanceIds: [cleanInstance] });

    expect(doc.undo.undoStackLength).toBe(before);
  });

  it('skips nodes in the selection that are not instances', async () => {
    const { graph, instanceA, plainFrame } = await scene();

    const result = await resetInstance({ instanceIds: [plainFrame, instanceA] });

    expect(result.ok).toBe(true);
    // Skipping the frame must not stop the instance beside it being reset —
    // `ok` alone is also what an operation that skipped everything reports.
    expect(instanceOverrides(graph, graph.getNode(instanceA)!)).toEqual([]);
  });
});

describe('resetInstanceOverride', () => {
  it('applies a descriptor only where it applies', async () => {
    // A selection can mix components: one instance's property def is a word the
    // other has never heard. Both instances DO override a property named
    // "Label", so only the def id tells the two apart.
    const { graph, instanceA, instanceB, cardPropertyId, badgePropertyId } = await scene();

    await resetInstanceOverride({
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
