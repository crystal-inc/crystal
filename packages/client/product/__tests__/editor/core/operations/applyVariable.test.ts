import { uniformValue } from '@repo/shared';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  yXmlFragmentToProsemirrorJSON,
  prosemirrorJSONToYXmlFragment,
} from 'y-prosemirror';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  setPropertySource,
  WorkspaceActionRunner,
  type WorkspaceDoc,
} from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import type { Variable, VariableSet } from '@repo/engine/variables';
import { asPureReference } from '@repo/engine/variables';
import { textSchema } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { addTestSet, setTestVariable } from '../../../_variableTestUtils';
import {
  applyVariable,
  removeVariable,
  isVariableApplied,
  canApplyVariable,
  clearBindingAt,
} from '@/features/editor/core/operations/values';

import { createTestNode } from '@repo/engine/testing';
import { compositePropertySourceTargetForToken } from '@repo/engine/tokens';

/**
 * Integration tests for `applyVariable` and friends. Each test boots a
 * fresh in-memory `WorkspaceDoc` (no IDB), attaches the scene store shim,
 * adds nodes + variables, then asserts the actual binding entries written
 * AND the resolved values landing on the node properties.
 *
 * These are unit tests in the sense that they don't render React or hit
 * real persistence — but they do exercise the production wiring
 * (currentDoc + scene-store shim + engine writeResolvedValue) end-to-end
 * inside a single in-memory doc.
 */

let cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `ws-${Math.random().toString(36).slice(2)}`,
  });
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

function makeSet(id: string, variables: Record<string, Variable>): VariableSet {
  return { id, name: id, variables };
}

/**
 * Seeds a text run into a text node's PM fragment so that mark-application
 * calls (`addMark`) have a non-zero range to stamp. Must be called after
 * `graph.addNode` — the factory's temp Y.Doc fragment is replaced on addNode,
 * so we write into the graph's fragment via `updateComponent`.
 */
async function seedTextRun(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  nodeId: string,
): Promise<void> {
  const tmpDoc = new Y.Doc();
  const tmpFragment = tmpDoc.get('f', Y.XmlFragment);
  const docJson = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        attrs: { textAlign: 'left', paragraphSpacing: 0 },
        content: [{ type: 'text', text: 'Hello' }],
      },
    ],
  };
  prosemirrorJSONToYXmlFragment(textSchema, docJson, tmpFragment);
  await doc.atomic('seed text', () =>
    graph.updateComponent(nodeId, 'text', { doc: tmpFragment }),
  );
}

async function addVariable(
  doc: WorkspaceDoc,
  setId: string,
  variable: Variable,
) {
  await doc.atomic('seed variable', () => {
    if (!doc.variableStore.getSet(setId)) {
      addTestSet(doc.variableStore, makeSet(setId, {}));
    }
    setTestVariable(doc.variableStore, setId, variable.name, variable);
  });
}

async function applyComposite(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  nodeId: string,
  variable: { readonly name: string; readonly type: Variable['type'] },
): Promise<boolean> {
  const page = doc
    .getPages()
    .find((candidate) => candidate.sceneGraph === graph);
  const target = compositePropertySourceTargetForToken(variable.type);
  if (!page || !target) return false;
  const result = await new WorkspaceActionRunner(doc).run(
    'Apply composite Property source',
    (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId },
        bindingTarget: target,
        authoredSource: `{${variable.name}}`,
      }),
  );
  return result.ok && result.value.ok;
}

describe('applyVariable — atomic color → fill paint', () => {
  it('binds the fill paint and writes the resolved RGBA', async () => {
    const { doc, graph } = await setup();
    const node = createTestNode('rect', {
      fills: {
        fills: [
          {
            referenceId: 'fill-A',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });
    await doc.atomic('add node', () => graph.addNode(node));
    await addVariable(doc, 'colors', {
      name: 'brand.primary',
      type: 'color',
      value: { type: 'color', source: '#ff0000ff' } as Variable['value'],
    });

    await doc.atomic('apply', () =>
      expect(
        applyVariable(
          node.id,
          { name: 'brand.primary', type: 'color' },
          { variableStore: doc.variableStore },
        ),
      ).toBe(true),
    );

    const updated = graph.getNode(node.id)!;
    // Binding entry written under the fill key.
    expect(
      asPureReference(
        updated.components.valueSources?.sources['fill:fill-A:paint']?.source ??
          '',
      ),
    ).toBe('brand.primary');
    // Resolved RGBA written to the fill's paint.
    const paint = updated.components.fills!.fills[0]!.paint;
    expect(paint).toEqual({ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } });
  });

  it('isVariableApplied / canApplyVariable behave correctly across the apply → remove cycle', async () => {
    const { doc, graph } = await setup();
    const node = createTestNode('rect', {
      fills: {
        fills: [
          {
            referenceId: 'fill-A',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });
    await doc.atomic('add node', () => graph.addNode(node));
    await addVariable(doc, 'colors', {
      name: 'c.x',
      type: 'color',
      value: { type: 'color', source: '#000000ff' } as Variable['value'],
    });
    const ref = { name: 'c.x', type: 'color' } as const;

    expect(canApplyVariable(node.id, ref)).toBe(true);
    expect(isVariableApplied(node.id, ref)).toBe(false);

    await doc.atomic('apply', () =>
      applyVariable(node.id, ref, { variableStore: doc.variableStore }),
    );
    expect(isVariableApplied(node.id, ref)).toBe(true);

    await doc.atomic('remove', () => removeVariable(node.id, ref));
    expect(isVariableApplied(node.id, ref)).toBe(false);
    // Binding component is dropped entirely once the last entry goes.
    expect(graph.getNode(node.id)!.components.valueSources).toBeUndefined();
  });
});

describe('applyVariable — typography (composite fanout)', () => {
  it('binds 8 text fields and writes the resolved sub-values to each', async () => {
    const { doc, graph } = await setup();
    const node = createTestNode('text');
    await doc.atomic('add node', () => graph.addNode(node));

    // Seed a text run so addMark has a non-zero range to stamp.
    await seedTextRun(doc, graph, node.id);

    await addVariable(doc, 'typo', {
      name: 'typo.heading',
      type: 'typography',
      value: {
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: '32',
          fontWeight: '700',
          lineHeight: '40',
          letterSpacing: '0.5',
          paragraphSpacing: '12',
          textCase: 'upper',
          textDecoration: 'none',
        },
      } as Variable['value'],
    });
    const ref = { name: 'typo.heading', type: 'typography' } as const;

    expect(await applyComposite(doc, graph, node.id, ref)).toBe(true);

    const updated = graph.getNode(node.id)!;
    const sources = updated.components.valueSources!.sources;
    // All 8 text-field keys bound.
    for (const field of [
      'fontFamily',
      'fontSize',
      'fontWeight',
      'lineHeight',
      'letterSpacing',
      'paragraphSpacing',
      'textCase',
      'textDecoration',
    ]) {
      expect(asPureReference(sources[`text:${field}`]?.source ?? '')).toBe(
        'typo.heading',
      );
      expect(sources[`text:${field}`]?.subField).toBe(field);
    }

    // Walk the PM JSON to verify resolved values landed in the correct storage layers.
    type PMNode = {
      type: string;
      text?: string;
      attrs?: Record<string, unknown>;
      marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
      content?: PMNode[];
    };
    type PMDoc = { type: string; content?: PMNode[] };
    const json = yXmlFragmentToProsemirrorJSON(
      updated.components.text!.doc,
    ) as PMDoc;
    const para = json.content?.[0];
    expect(para?.type).toBe('paragraph');

    // paragraphSpacing is a paragraph-level attr (Stage 1 PM schema refactor).
    expect(para?.attrs?.paragraphSpacing).toBe(12);

    // Run-level marks — find the text run.
    const textRun = para?.content?.find((n) => n.type === 'text');
    const marksByType = new Map(
      textRun?.marks?.map((m) => [m.type, m.attrs]) ?? [],
    );
    expect(marksByType.get('fontSize')?.value).toBe(32);
    expect(marksByType.get('fontFamily')?.value).toBe('Inter');
    expect(marksByType.get('fontWeight')?.value).toBe(700);
    // lineHeight + letterSpacing land as tagged-union shapes the renderer's
    // `resolveLineHeight` / `resolveLetterSpacing` expect (`value.unit` !==
    // undefined). The unit lands as `'px'` even when the variable source was
    // `'120%'` or `'auto'` because the resolved-value roundtrip narrows
    // dimensions before writeBack sees them; tracked as
    // TODO(typography-tagged-units).
    expect(marksByType.get('lineHeight')?.value).toEqual({
      unit: 'px',
      value: 40,
    });
    expect(marksByType.get('letterSpacing')?.value).toEqual({
      unit: 'px',
      value: 0.5,
    });
    // textCase mark uses the engine vocabulary — the renderer's `applyTextCase`
    // switch matches `'upper' | 'lower' | 'title' | 'small-caps'`. CSS-style
    // values from variables would silently fall through the switch.
    expect(marksByType.get('textCase')?.value).toBe('upper');
    expect(marksByType.get('textDecoration')?.value).toBe('none');
  });

  it('canApplyVariable returns false on non-text nodes', async () => {
    const { doc, graph } = await setup();
    const rect = createTestNode('rect');
    await doc.atomic('add node', () => graph.addNode(rect));
    expect(
      canApplyVariable(rect.id, { name: 'typo.x', type: 'typography' }),
    ).toBe(false);
  });

  it('removeVariable unbinds every sub-field', async () => {
    const { doc, graph } = await setup();
    const node = createTestNode('text');
    await doc.atomic('add node', () => graph.addNode(node));
    await addVariable(doc, 'typo', {
      name: 't.x',
      type: 'typography',
      value: {
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: '16',
          fontWeight: '400',
          lineHeight: '20',
          letterSpacing: '0',
        },
      } as Variable['value'],
    });
    const ref = { name: 't.x', type: 'typography' } as const;

    expect(await applyComposite(doc, graph, node.id, ref)).toBe(true);
    expect(isVariableApplied(node.id, ref)).toBe(true);

    await doc.atomic('remove', () => removeVariable(node.id, ref));
    expect(isVariableApplied(node.id, ref)).toBe(false);
    expect(graph.getNode(node.id)!.components.valueSources).toBeUndefined();
  });
});

describe('applyVariable — border (composite fanout to first stroke)', () => {
  it('binds stroke paint + width and writes resolved values', async () => {
    const { doc, graph } = await setup();
    const node = createTestNode('rect', {
      strokes: {
        strokes: [
          {
            referenceId: 'stroke-A',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            weight: uniformValue(1),
            opacity: 1,
            position: 'center',
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });
    await doc.atomic('add node', () => graph.addNode(node));
    await addVariable(doc, 'borders', {
      name: 'border.thick',
      type: 'border',
      value: {
        type: 'border',
        parts: {
          color: '#ff0000ff',
          width: '4',
          style: 'solid',
        },
      } as Variable['value'],
    });

    expect(
      await applyComposite(doc, graph, node.id, {
        name: 'border.thick',
        type: 'border',
      }),
    ).toBe(true);

    const stroke = graph.getNode(node.id)!.components.strokes!.strokes[0]!;
    expect(stroke.paint).toEqual({
      type: 'solid',
      color: { r: 1, g: 0, b: 0, a: 1 },
    });
    expect(stroke.weight).toEqual(uniformValue(4));

    const sources = graph.getNode(node.id)!.components.valueSources!.sources;
    expect(
      asPureReference(sources['stroke:stroke-A:paint']?.source ?? ''),
    ).toBe('border.thick');
    expect(
      asPureReference(sources['stroke:stroke-A:width']?.source ?? ''),
    ).toBe('border.thick');
  });

  it('canApplyVariable returns false on a node with no strokes', async () => {
    const { doc, graph } = await setup();
    const node = createTestNode('rect');
    await doc.atomic('add node', () => graph.addNode(node));
    expect(canApplyVariable(node.id, { name: 'b', type: 'border' })).toBe(
      false,
    );
  });
});

describe('applyVariable — boxShadow (composite fanout to first effect)', () => {
  it('binds 5 effect fields and writes resolved sub-values', async () => {
    const { doc, graph } = await setup();
    const node = createTestNode('rect', {
      effects: {
        effects: [
          {
            referenceId: 'effect-A',
            type: 'dropShadow',
            color: { r: 0, g: 0, b: 0, a: 0.25 },
            offset: { x: 0, y: 4 },
            radius: 8,
            spread: 0,
            visible: true,
          },
        ],
      },
    });
    await doc.atomic('add node', () => graph.addNode(node));
    await addVariable(doc, 'shadows', {
      name: 'sh.lg',
      type: 'boxShadow',
      value: {
        type: 'boxShadow',
        parts: {
          type: 'dropShadow',
          x: '2',
          y: '6',
          blur: '12',
          spread: '1',
          color: '#00000066',
        },
      } as Variable['value'],
    });

    expect(
      await applyComposite(doc, graph, node.id, {
        name: 'sh.lg',
        type: 'boxShadow',
      }),
    ).toBe(true);

    const effect = graph.getNode(node.id)!.components.effects!.effects[0]!;
    expect(effect.offset).toEqual({ x: 2, y: 6 });
    expect(effect.radius).toBe(12);
    expect(effect.spread).toBe(1);
    expect(effect.color).toEqual({ r: 0, g: 0, b: 0, a: 0.4 });
  });
});

describe('clearBindingAt — atomic single-target detach', () => {
  it('drops a single binding without needing variable info', async () => {
    const { doc, graph } = await setup();
    const node = createTestNode('rect', {
      fills: {
        fills: [
          {
            referenceId: 'fill-A',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: 'normal',
          },
        ],
      },
    });
    await doc.atomic('add node', () => graph.addNode(node));
    await addVariable(doc, 'colors', {
      name: 'c.x',
      type: 'color',
      value: { type: 'color', source: '#000000ff' } as Variable['value'],
    });
    await doc.atomic('apply', () =>
      applyVariable(
        node.id,
        { name: 'c.x', type: 'color' },
        { variableStore: doc.variableStore },
      ),
    );
    expect(
      graph.getNode(node.id)!.components.valueSources?.sources[
        'fill:fill-A:paint'
      ],
    ).toBeDefined();

    await doc.atomic('clear', () =>
      clearBindingAt(node.id, {
        kind: 'fill',
        fillKey: 'fill-A',
        field: 'paint',
      }),
    );
    expect(graph.getNode(node.id)!.components.valueSources).toBeUndefined();
  });
});
