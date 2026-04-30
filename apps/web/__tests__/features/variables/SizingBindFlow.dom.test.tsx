/**
 * Reproduces the user-reported flow: bind a `sizing` variable (e.g.
 * "asd.d" = 102px) to a node's width via the picker, expect the node's
 * `transform.width` to update to 102. The screenshot shows W=109 (original)
 * even though the binding pill renders {asd.d} — proves the value-write
 * arm of `applyVariable` did not fire even though the binding-entry arm did.
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { cleanup } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { applyVariable } from '@/features/editor/core/operations/variables/apply';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { renderWithDoc } from '../../_test-utils';
import { DIMENSION_CASES } from '@engine-test/variables/_dimensionCases';

describe('binding sizing variable to a node width — full flow', () => {
  afterEach(() => cleanup());

  it('REGRESSION: writes value even if currentDoc pointer is unset (e.g. bootstrap race)', async () => {
    const { doc } = await renderWithDoc(<div />, {
      setup: (doc) => {
        doc.variableStore.addSet({
          id: 's',
          name: 'Sizing',
          variables: { 'asd.d': { name: 'asd.d', type: 'sizing', value: { type: 'sizing', source: '102px' } } },
        });
      },
    });

    // Deliberately do NOT call setCurrentDoc here — exercise the failure
    // mode where the module-level doc pointer is null at bind time.
    setCurrentDoc(null);
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);

    const rect = createNode('rect', { x: 0, y: 0, width: 109, height: 70 });
    page.sceneGraph.addNode(rect);

    doc.labeledTransact('Bind variable', () => {
      applyVariable(rect.id, { name: 'asd.d', type: 'sizing' }, { variableStore: doc.variableStore }, {
        target: { kind: 'transform', field: 'width' },
      });
    });

    const stored = page.sceneGraph.getNode(rect.id);
    // Binding entry must exist (proves the binding-write arm fires)
    expect(stored?.components.variableBindings?.bindings).toMatchObject({
      'transform:width': { variablePath: 'asd.d' },
    });
    // And the resolved value must land — this is the failure mode that
    // matches the user-reported screenshot (W=109 with binding pill set).
    expect(stored?.components.transform.width).toBe(102);
  });

  for (const { source, expectedPx } of DIMENSION_CASES) {
    it(`source "${source}" lands as transform.width=${expectedPx}`, async () => {
      const { doc } = await renderWithDoc(<div />, {
        setup: (doc) => {
          doc.variableStore.addSet({
            id: 's',
            name: 'Sizing',
            variables: {
              'asd.d': { name: 'asd.d', type: 'sizing', value: { type: 'sizing', source } },
            },
          });
        },
      });

      // Wire the imperative pointers the picker → applyVariable chain reads.
      setCurrentDoc(doc);
      const page = doc.getPages()[0]!;
      attachSceneGraph(page.sceneGraph);

      const rect = createNode('rect', { x: 0, y: 0, width: 109, height: 70 });
      page.sceneGraph.addNode(rect);

      // Mirror useVariablePicker.bind: applyVariable inside labeledTransact.
      doc.labeledTransact('Bind variable', () => {
        applyVariable(rect.id, { name: 'asd.d', type: 'sizing' }, { variableStore: doc.variableStore }, {
          target: { kind: 'transform', field: 'width' },
        });
      });

      const stored = page.sceneGraph.getNode(rect.id);
      expect(stored?.components.transform.width).toBe(expectedPx);
      expect(stored?.components.variableBindings?.bindings).toMatchObject({
        'transform:width': { variablePath: 'asd.d' },
      });
    });
  }
});
