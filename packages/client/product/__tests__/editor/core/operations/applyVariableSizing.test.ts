/**
 * Binding a sizing variable to a node sets its transform.width (or height)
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
import { canBindVariable, asPureReference } from '@repo/engine/variables';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { applyVariable } from '@/features/editor/core/operations/values/apply';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { DIMENSION_CASES } from '@engine-test/variables/_dimensionCases';
import { addTestSet, setTestVariable } from '../../../_variableTestUtils';

describe('applyVariable — sizing/color parity', () => {
  let doc: WorkspaceDoc;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `t-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);

    addTestSet(doc.variableStore, {
      id: 's',
      name: 'Tokens',
      variables: {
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

    const ok = applyVariable(
      rect.id,
      { name: 'color.brand', type: 'color' },
      { variableStore: doc.variableStore },
    );
    expect(ok).toBe(true);

    const stored = page.sceneGraph.getNode(rect.id);
    const fill = stored?.components.fills?.fills[0];
    expect(fill?.paint).toMatchObject({
      type: 'solid',
      color: { r: 1, g: 0, b: 0 },
    });
  });

  it('sizing binding writes width=120 to transform', () => {
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);

    const ok = applyVariable(
      rect.id,
      { name: 'size.lg', type: 'sizing' },
      { variableStore: doc.variableStore },
    );
    expect(ok).toBe(true);

    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.transform.width).toBe(120);
  });

  it('sizing binding propagates value changes to bound width', async () => {
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);

    applyVariable(
      rect.id,
      { name: 'size.lg', type: 'sizing' },
      { variableStore: doc.variableStore },
    );
    expect(page.sceneGraph.getNode(rect.id)?.components.transform.width).toBe(
      120,
    );

    // Now mutate the variable's source: 120 → 240, expect bound nodes to follow.
    setTestVariable(doc.variableStore, 's', 'size.lg', {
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

  it('sizing binding records the binding entry', () => {
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);

    applyVariable(
      rect.id,
      { name: 'size.lg', type: 'sizing' },
      { variableStore: doc.variableStore },
    );

    const stored = page.sceneGraph.getNode(rect.id);
    const sources = stored?.components.valueSources?.sources;
    expect(
      Object.values(sources ?? {}).some(
        (s) => asPureReference(s.source) === 'size.lg',
      ),
    ).toBe(true);
  });

  // Probe: which variable types can the width-picker show?
  // Mirrors the picker's filter (canBindVariable) for transform.width.
  it.each([
    ['sizing', true],
    ['dimension', true], // registry explicitly advertises Dimension for Width
    ['spacing', false], // distinct subtype — picker filters out
    ['number', true], // general umbrella — binds to any numeric slot (type hierarchy)
    ['borderRadius', false],
    ['fontSize', false],
  ])('canBindVariable(type=%j → transform.width) = %j', (type, expected) => {
    const variable = {
      name: 'v',
      type,
      value: { type, source: '10' },
    } as Parameters<typeof canBindVariable>[0];
    const allowed = canBindVariable(variable, {
      kind: 'transform',
      field: 'width',
    });
    expect(allowed).toBe(expected);
  });

  // Coverage matrix: every dimension source × bind to width → transform.width
  // ends up in px via the same code path the picker uses. SceneGraph pixel-snaps
  // transform writes (roundTransform), so the stored width is Math.round(expectedPx)
  // — sub-pixel resolutions like "50%" → 0.5 land as 1.
  describe.each(DIMENSION_CASES)(
    'binding sizing source "$source" → transform.width',
    ({ source, expectedPx }) => {
      const expectedWidth = Math.round(expectedPx);
      it(`writes ${expectedWidth} to width`, () => {
        const page = doc.getPages()[0]!;
        setTestVariable(doc.variableStore, 's', 'width.token', {
          name: 'width.token',
          type: 'sizing',
          value: { type: 'sizing', source },
        });

        const rect = createNode('rect', {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        });
        page.sceneGraph.addNode(rect);

        applyVariable(
          rect.id,
          { name: 'width.token', type: 'sizing' },
          { variableStore: doc.variableStore },
          {
            target: { kind: 'transform', field: 'width' },
          },
        );

        expect(
          page.sceneGraph.getNode(rect.id)?.components.transform.width,
        ).toBe(expectedWidth);
      });
    },
  );

  // Tokens-Studio parity: left-click apply (no explicit target) for `sizing`
  // fans out to BOTH transform.width AND transform.height.
  it('sizing default apply binds both width AND height', () => {
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);

    applyVariable(
      rect.id,
      { name: 'size.lg', type: 'sizing' },
      { variableStore: doc.variableStore },
    );

    const stored = page.sceneGraph.getNode(rect.id);
    expect(stored?.components.transform.width).toBe(120);
    expect(stored?.components.transform.height).toBe(120);
    const sources = stored?.components.valueSources?.sources ?? {};
    expect(asPureReference(sources['transform:width']?.source ?? '')).toBe(
      'size.lg',
    );
    expect(asPureReference(sources['transform:height']?.source ?? '')).toBe(
      'size.lg',
    );
  });
});
