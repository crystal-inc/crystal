/**
 * Verifies that `borderRadius` variables can bind to BOTH:
 *   - uniform target `cornerRadius:all` (one value writes `UniformValue`)
 *   - per-corner targets (`topLeft`/`topRight`/`bottomRight`/`bottomLeft`)
 *     individually (each writes one slot of `PerCornerValue`)
 *
 * Regression guard for the refactor that replaced the custom shorthand
 * input with `PropertyInput` — the uniform mode now goes through the same
 * binding pipeline as per-corner.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  propagateValueSources,
  WorkspaceActionRunner,
  type WorkspaceDoc,
} from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { perCornerValue, uniformValue } from '@repo/shared';
import { asPureReference } from '@repo/engine/variables';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { addTestSet, setTestVariable } from '../../../_variableTestUtils';
import { applyVariable } from '@/features/editor/core/operations/values/apply';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { DIMENSION_CASES } from '@engine-test/variables/_dimensionCases';

describe('borderRadius variable binding — uniform & per-corner', () => {
  let doc: WorkspaceDoc;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({ workspaceId: `cr-${crypto.randomUUID()}` });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);

    addTestSet(doc.variableStore, {
      id: 's',
      name: 'Radii',
      variables: {
        'radius.lg': { name: 'radius.lg', type: 'borderRadius', value: { type: 'borderRadius', source: '12' } },
      },
    });
  });

  it('uniform bind writes a canonical uniform cornerRadius and records the binding', () => {
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 , rotation: 0 } });
    rect.components.cornerRadius = { cornerRadius: uniformValue(0) };
    page.sceneGraph.addNode(rect);

    applyVariable(rect.id, { name: 'radius.lg', type: 'borderRadius' }, { variableStore: doc.variableStore });

    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.cornerRadius?.cornerRadius).toEqual(uniformValue(12));
    expect(asPureReference(stored?.components.valueSources?.sources['cornerRadius:all']?.source ?? '')).toBe('radius.lg');
  });

  it('per-corner bind writes only the targeted corner slot', () => {
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 , rotation: 0 } });
    rect.components.cornerRadius = {
      cornerRadius: perCornerValue({ topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 }),
    };
    page.sceneGraph.addNode(rect);

    applyVariable(
      rect.id,
      { name: 'radius.lg', type: 'borderRadius' },
      { variableStore: doc.variableStore },
      { target: { kind: 'cornerRadius', field: 'topLeft' } },
    );

    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.cornerRadius?.cornerRadius).toEqual(
      perCornerValue({ topLeft: 12, topRight: 0, bottomRight: 0, bottomLeft: 0 }),
    );
    expect(asPureReference(stored?.components.valueSources?.sources['cornerRadius:topLeft']?.source ?? '')).toBe('radius.lg');
  });

  it('uniform binding propagates value changes', async () => {
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 , rotation: 0 } });
    rect.components.cornerRadius = { cornerRadius: uniformValue(0) };
    page.sceneGraph.addNode(rect);

    applyVariable(rect.id, { name: 'radius.lg', type: 'borderRadius' }, { variableStore: doc.variableStore });
    expect(page.sceneGraph.getNode(rect.id)?.components.cornerRadius?.cornerRadius).toEqual(
      uniformValue(12),
    );

    setTestVariable(doc.variableStore, 's', 'radius.lg', {
      name: 'radius.lg',
      type: 'borderRadius',
      value: { type: 'borderRadius', source: '24' },
    });
    const result = await new WorkspaceActionRunner(doc).run(
      'Propagate values',
      (mutation) =>
        propagateValueSources(doc, mutation, new Set(['radius.lg'])),
    );
    expect(result.ok).toBe(true);

    expect(page.sceneGraph.getNode(rect.id)?.components.cornerRadius?.cornerRadius).toEqual(
      uniformValue(24),
    );
  });

  // Coverage matrix: every supported source shape (px / rem / em / % / negatives)
  // must round-trip through a uniform binding to a node's cornerRadius.
  describe.each(DIMENSION_CASES)('uniform bind with source "$source"', ({ source, expectedPx }) => {
    it(`writes cornerRadius=${expectedPx}`, () => {
      const page = doc.getPages()[0]!;
      setTestVariable(doc.variableStore, 's', 'r', {
        name: 'r',
        type: 'borderRadius',
        value: { type: 'borderRadius', source },
      });
      const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 , rotation: 0 } });
      rect.components.cornerRadius = { cornerRadius: uniformValue(0) };
      page.sceneGraph.addNode(rect);

      applyVariable(rect.id, { name: 'r', type: 'borderRadius' }, { variableStore: doc.variableStore });

      expect(page.sceneGraph.getNode(rect.id)?.components.cornerRadius?.cornerRadius).toEqual(
        uniformValue(Math.max(0, expectedPx)),
      );
    });
  });
});
