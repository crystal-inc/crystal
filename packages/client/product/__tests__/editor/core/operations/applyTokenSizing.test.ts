/**
 * Binding a sizing token to a node sets its transform.width (or height)
 * via the same code path the UI uses.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  propagateValueSources,
  WorkspaceActionRunner,
  type WorkspaceDoc,
} from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { canBindToken, asPureReference } from '@repo/engine/tokens';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { applyToken } from '@/features/editor/core/operations/values/apply';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { DIMENSION_CASES } from '@engine-test/tokens/_dimensionCases';
import { addTestSet, setTestToken } from '../../../_tokenTestUtils';

describe('applyToken — sizing/color parity', () => {
  let doc: WorkspaceDoc;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `t-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);

    addTestSet(doc.tokenStore, {
      id: 's',
      name: 'Tokens',
      tokens: {
        'size.lg': {
          name: 'size.lg',
          type: 'sizing',
          value: { type: 'sizing', source: '120' },
        },
        'color.brand': {
          name: 'color.brand',
          type: 'color',
          value: { type: 'color', source: '#ff0000' },
        },
      },
    });
  });

  it('color binding writes the resolved paint to a fill', () => {
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    rect.components.fills = {
      fills: [
        {
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          opacity: 1,
          visible: true,
          blendMode: 'normal',
        },
      ],
    };
    page.sceneGraph.addNode(rect);

    const ok = applyToken(
      rect.id,
      { name: 'color.brand', type: 'color' },
      { tokenStore: doc.tokenStore },
    );
    expect(ok).toBe(true);

    const stored = page.sceneGraph.getNode(rect.id);
    const fill = stored?.components.fills?.fills[0];
    expect(fill?.paint).toMatchObject({
      type: 'solid',
      color: { r: 1, g: 0, b: 0 },
    });
  });

  it('binds both default dimensions and follows a token value change', async () => {
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);

    expect(
      applyToken(
        rect.id,
        { name: 'size.lg', type: 'sizing' },
        { tokenStore: doc.tokenStore },
      ),
    ).toBe(true);
    const stored = page.sceneGraph.getNode(rect.id)!;
    expect(stored.components.transform).toMatchObject({
      width: 120,
      height: 120,
    });
    const sources = stored.components.valueSources?.sources ?? {};
    expect(asPureReference(sources['transform:width']?.source ?? '')).toBe(
      'size.lg',
    );
    expect(asPureReference(sources['transform:height']?.source ?? '')).toBe(
      'size.lg',
    );

    // Now mutate the token's source: 120 → 240, expect bound nodes to follow.
    setTestToken(doc.tokenStore, 's', 'size.lg', {
      name: 'size.lg',
      type: 'sizing',
      value: { type: 'sizing', source: '240' },
    });
    const result = await new WorkspaceActionRunner(doc).run(
      'Propagate values',
      (mutation) => propagateValueSources(doc, mutation, new Set(['size.lg'])),
    );
    expect(result.ok).toBe(true);

    expect(page.sceneGraph.getNode(rect.id)?.components.transform.width).toBe(
      240,
    );
  });

  // Coverage matrix: every dimension source × bind to width → transform.width
  // ends up in px via the same code path the picker uses. SceneGraph pixel-snaps
  // transform writes (roundTransform), so the stored width is Math.round(expectedPx)
  // — sub-pixel resolutions like "50%" → 0.5 land as 1.
  it('writes every sizing source to a separate initially unbound width', () => {
    const graph = doc.getPages()[0]!.sceneGraph;
    for (const [index, { source, expectedPx }] of DIMENSION_CASES.entries()) {
      const name = `width.case${index}`;
      setTestToken(doc.tokenStore, 's', name, {
        name,
        type: 'sizing',
        value: { type: 'sizing', source },
      });
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      });
      graph.addNode(rect);
      expect(
        applyToken(
          rect.id,
          { name, type: 'sizing' },
          { tokenStore: doc.tokenStore },
          { target: { kind: 'transform', field: 'width' } },
        ),
        source,
      ).toBe(true);
      const stored = graph.getNode(rect.id)!;
      expect(stored.components.transform.width, source).toBe(
        Math.round(expectedPx),
      );
      expect(stored.components.transform.height, source).toBe(50);
      expect(
        asPureReference(
          stored.components.valueSources?.sources['transform:width']?.source ??
            '',
        ),
        source,
      ).toBe(name);
    }
  });
});

// Probe: which token types can the width-picker show?
// Mirrors the picker's filter (canBindToken) for transform.width.
it.each([
  ['sizing', true],
  ['dimension', true], // registry explicitly advertises Dimension for Width
  ['spacing', false], // distinct subtype — picker filters out
  ['number', true], // general umbrella — binds to any numeric slot (type hierarchy)
  ['borderRadius', false],
  ['fontSize', false],
])('canBindToken(type=%j → transform.width) = %j', (type, expected) => {
  const token = {
    name: 'v',
    type,
    value: { type, source: '10' },
  } as Parameters<typeof canBindToken>[0];
  const allowed = canBindToken(token, {
    kind: 'transform',
    field: 'width',
  });
  expect(allowed).toBe(expected);
});
