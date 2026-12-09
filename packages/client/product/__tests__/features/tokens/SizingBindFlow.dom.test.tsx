/**
 * Full flow: bind a `sizing` token (e.g. "asd.d" = 102px) to a node's
 * width via the picker, expect `transform.width` to update to 102.
 * Guards both arms of `applyToken`: the binding-entry write AND the
 * resolved-value write must fire — a regression that wrote only the
 * binding entry would leave the original width in place.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { applyToken } from '@/features/editor/core/operations/values/apply';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { renderWithDoc } from '../../_test-utils';
import { DIMENSION_CASES } from '@engine-test/tokens/_dimensionCases';
import { addTestSet } from '../../_tokenTestUtils';

describe('binding sizing token to a node width — full flow', () => {
  afterEach(() => cleanup());

  it('REGRESSION: writes value even if currentDoc pointer is unset (e.g. bootstrap race)', async () => {
    const { doc } = await renderWithDoc(<div />, {
      setup: (doc) => {
        addTestSet(doc.tokenStore, {
          id: 's',
          name: 'Sizing',
          tokens: {
            'asd.d': {
              name: 'asd.d',
              type: 'sizing',
              value: { type: 'sizing', source: '102px' },
            },
          },
        });
      },
    });

    // Deliberately do NOT call setCurrentDoc here — exercise the failure
    // mode where the module-level doc pointer is null at bind time.
    setCurrentDoc(null);
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);

    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 109, height: 70, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);

    await doc.atomic('Bind token', () => {
      applyToken(
        rect.id,
        { name: 'asd.d', type: 'sizing' },
        { tokenStore: doc.tokenStore },
        {
          target: { kind: 'transform', field: 'width' },
        },
      );
    });

    const stored = page.sceneGraph.getNode(rect.id);
    // Binding entry must exist (proves the binding-write arm fires)
    expect(stored?.components.valueSources?.sources).toMatchObject({
      'transform:width': { source: '{asd.d}' },
    });
    // And the resolved value must land — the failure mode is W stays at
    // its original value while the binding pill renders.
    expect(stored?.components.transform.width).toBe(102);
  });

  // SceneGraph pixel-snaps transform writes (roundTransform), so sub-pixel
  // resolutions like "50%" → 0.5 land as Math.round(expectedPx) = 1.
  for (const { source, expectedPx } of DIMENSION_CASES) {
    const expectedWidth = Math.round(expectedPx);
    it(`source "${source}" lands as transform.width=${expectedWidth}`, async () => {
      const { doc } = await renderWithDoc(<div />, {
        setup: (doc) => {
          addTestSet(doc.tokenStore, {
            id: 's',
            name: 'Sizing',
            tokens: {
              'asd.d': {
                name: 'asd.d',
                type: 'sizing',
                value: { type: 'sizing', source },
              },
            },
          });
        },
      });

      // Wire the imperative pointers the picker → applyToken chain reads.
      setCurrentDoc(doc);
      const page = doc.getPages()[0]!;
      attachSceneGraph(page.sceneGraph);

      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 109, height: 70, rotation: 0 },
      });
      page.sceneGraph.addNode(rect);

      // Mirror useTokenPicker.bind: applyToken inside doc.atomic.
      await doc.atomic('Bind token', () => {
        applyToken(
          rect.id,
          { name: 'asd.d', type: 'sizing' },
          { tokenStore: doc.tokenStore },
          {
            target: { kind: 'transform', field: 'width' },
          },
        );
      });

      const stored = page.sceneGraph.getNode(rect.id);
      expect(stored?.components.transform.width).toBe(expectedWidth);
      expect(stored?.components.valueSources?.sources).toMatchObject({
        'transform:width': { source: '{asd.d}' },
      });
    });
  }
});
