import { uniformValue } from '@repo/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import type { Variable } from '@repo/engine/variables';
import { asPureReference } from '@repo/engine/variables';
import { createNode } from '@repo/engine/nodes';
import { createDefaultStroke } from '@repo/paint';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { applyVariable, removeVariable, isVariableApplied } from '@/features/editor/core/operations/values/apply';
import { setTestVariable } from '../../../_variableTestUtils';

/**
 * Integration test for the FLAGGED edge: binding a `borderWidth` variable to a
 * node with ≥2 UNSTAMPED strokes must fan out through the product apply path
 * (`apply.ts` → writeValueSourceEntries + a per-target resolveAndWriteSource
 * loop) and bind EACH stroke DISTINCTLY, writing the resolved width to BOTH.
 *
 * The engine's `fanoutItemIndex.test.ts` covers the `writeValueSourceEntries`
 * primitive in isolation. This locks the product wiring on top — crucially the
 * SECOND loop (`resolveAndWriteSource` per target) must land each resolved px on
 * its own stroke, not clobber item 0 twice.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

async function setup(): Promise<{ doc: WorkspaceDoc; graph: SceneGraph }> {
  const doc = await WorkspaceTesting.open({ workspaceId: `ws-${Math.random().toString(36).slice(2)}` });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const detachScene = attachSceneGraph(page.sceneGraph);
  cleanups.push(() => {
    detachScene();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, graph: page.sceneGraph };
}

describe('applyVariable — borderWidth fan-out over 2 UNSTAMPED strokes', () => {
  it('binds each stroke distinctly and writes the resolved width to BOTH', async () => {
    const { doc, graph } = await setup();
    // Two strokes with NO referenceId (fresh strokes, widths 1 and 3).
    const node = createNode('rect', {
      transform: { width: 100 , x: 0, y: 0, height: 100, rotation: 0 },
      strokes: { strokes: [createDefaultStroke(), { ...createDefaultStroke(), weight: uniformValue(3) }] },
    });
    await doc.atomic('add node', () => graph.addNode(node));

    await doc.atomic('seed var', () => {
      doc.variableStore.addSet({ id: 'b', name: 'b', variables: {} });
      setTestVariable(doc.variableStore, 'b', 'border.w', {
        name: 'border.w',
        type: 'borderWidth',
        value: { type: 'borderWidth', source: '5' } as Variable['value'],
      });
    });

    await doc.atomic('bind', () =>
      expect(applyVariable(node.id, { name: 'border.w', type: 'borderWidth' }, { variableStore: doc.variableStore })).toBe(
        true,
      ),
    );

    const strokes = graph.getNode(node.id)!.components.strokes!.strokes;
    // BOTH strokes resolved to width 5 — the second loop did not clobber item 0.
    expect(strokes[0]!.weight).toEqual(uniformValue(5));
    expect(strokes[1]!.weight).toEqual(uniformValue(5));

    // BOTH strokes stamped with DISTINCT referenceIds.
    const ref0 = strokes[0]!.referenceId;
    const ref1 = strokes[1]!.referenceId;
    expect(ref0).toBeDefined();
    expect(ref1).toBeDefined();
    expect(ref0).not.toBe(ref1);

    // Two distinct binding entries, each pointing at its own stroke's width.
    const sources = graph.getNode(node.id)!.components.valueSources!.sources;
    expect(asPureReference(sources[`stroke:${ref0}:width`]?.source ?? '')).toBe('border.w');
    expect(asPureReference(sources[`stroke:${ref1}:width`]?.source ?? '')).toBe('border.w');

    // Toggle predicate sees BOTH slots bound → "applied".
    expect(isVariableApplied(node.id, { name: 'border.w', type: 'borderWidth' })).toBe(true);
  });

  it('removeVariable clears EVERY stroke binding, not just the first', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', {
      transform: { width: 100 , x: 0, y: 0, height: 100, rotation: 0 },
      strokes: { strokes: [createDefaultStroke(), { ...createDefaultStroke(), weight: uniformValue(3) }] },
    });
    await doc.atomic('add node', () => graph.addNode(node));
    await doc.atomic('seed var', () => {
      doc.variableStore.addSet({ id: 'b', name: 'b', variables: {} });
      setTestVariable(doc.variableStore, 'b', 'border.w', {
        name: 'border.w',
        type: 'borderWidth',
        value: { type: 'borderWidth', source: '5' } as Variable['value'],
      });
    });
    const ref = { name: 'border.w', type: 'borderWidth' } as const;

    await doc.atomic('bind', () => applyVariable(node.id, ref, { variableStore: doc.variableStore }));
    expect(isVariableApplied(node.id, ref)).toBe(true);

    await doc.atomic('unbind', () => removeVariable(node.id, ref));
    // Every stroke binding cleared; the component drops entirely.
    expect(isVariableApplied(node.id, ref)).toBe(false);
    expect(graph.getNode(node.id)!.components.valueSources).toBeUndefined();
  });
});
