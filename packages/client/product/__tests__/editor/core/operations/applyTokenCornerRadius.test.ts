/**
 * Verifies that `borderRadius` tokens can bind to BOTH:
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
import { asPureReference } from '@repo/engine/tokens';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { addTestSet, setTestToken } from '../../../_tokenTestUtils';
import { applyToken } from '@/features/editor/core/operations/values/apply';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { DIMENSION_CASES } from '@engine-test/tokens/_dimensionCases';

describe('borderRadius token binding — uniform & per-corner', () => {
  let doc: WorkspaceDoc;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `cr-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);

    addTestSet(doc.tokenStore, {
      id: 's',
      name: 'Radii',
      tokens: {
        'radius.lg': {
          name: 'radius.lg',
          type: 'borderRadius',
          value: { type: 'borderRadius', source: '12' },
        },
      },
    });
  });

  it('per-corner bind writes only the targeted corner slot', () => {
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    rect.components.cornerRadius = {
      cornerRadius: perCornerValue({
        topLeft: 0,
        topRight: 0,
        bottomRight: 0,
        bottomLeft: 0,
      }),
    };
    page.sceneGraph.addNode(rect);

    applyToken(
      rect.id,
      { name: 'radius.lg', type: 'borderRadius' },
      { tokenStore: doc.tokenStore },
      { target: { kind: 'cornerRadius', field: 'topLeft' } },
    );

    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.cornerRadius?.cornerRadius).toEqual(
      perCornerValue({
        topLeft: 12,
        topRight: 0,
        bottomRight: 0,
        bottomLeft: 0,
      }),
    );
    expect(
      asPureReference(
        stored?.components.valueSources?.sources['cornerRadius:topLeft']
          ?.source ?? '',
      ),
    ).toBe('radius.lg');
  });

  it('persists a uniform corner radius binding and follows its token', async () => {
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    rect.components.cornerRadius = { cornerRadius: uniformValue(0) };
    page.sceneGraph.addNode(rect);

    applyToken(
      rect.id,
      { name: 'radius.lg', type: 'borderRadius' },
      { tokenStore: doc.tokenStore },
    );
    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.cornerRadius?.cornerRadius).toEqual(
      uniformValue(12),
    );
    expect(
      asPureReference(
        stored?.components.valueSources?.sources['cornerRadius:all']?.source ??
          '',
      ),
    ).toBe('radius.lg');

    setTestToken(doc.tokenStore, 's', 'radius.lg', {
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

    expect(
      page.sceneGraph.getNode(rect.id)?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(24));
  });

  // Coverage matrix: every supported source shape (px / rem / em / % / negatives)
  // must round-trip through a uniform binding to a node's cornerRadius.
  it('writes every radius source to a separate initially zero uniform radius', () => {
    const graph = doc.getPages()[0]!.sceneGraph;
    for (const [index, { source, expectedPx }] of DIMENSION_CASES.entries()) {
      const name = `radius.case${index}`;
      setTestToken(doc.tokenStore, 's', name, {
        name,
        type: 'borderRadius',
        value: { type: 'borderRadius', source },
      });
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      });
      rect.components.cornerRadius = { cornerRadius: uniformValue(0) };
      graph.addNode(rect);
      expect(
        applyToken(
          rect.id,
          { name, type: 'borderRadius' },
          { tokenStore: doc.tokenStore },
        ),
        source,
      ).toBe(true);
      const stored = graph.getNode(rect.id)!;
      expect(stored.components.cornerRadius?.cornerRadius, source).toEqual(
        uniformValue(Math.max(0, expectedPx)),
      );
      expect(
        asPureReference(
          stored.components.valueSources?.sources['cornerRadius:all']?.source ??
            '',
        ),
        source,
      ).toBe(name);
    }
  });
});
