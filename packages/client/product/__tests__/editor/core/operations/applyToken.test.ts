import { createDefaultStroke, type BuiltinEffect } from '@repo/paint';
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
import {
  type Token,
  type TokenSet,
  asPureReference,
  compositePropertySourceTargetForToken,
} from '@repo/engine/tokens';
import { createNode, textSchema } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { addTestSet, setTestToken } from '../../../_tokenTestUtils';
import {
  applyToken,
  removeToken,
  isTokenApplied,
  canApplyToken,
  clearBindingAt,
} from '@/features/editor/core/operations/values';

import { createTestNode } from '@repo/engine/testing';
/**
 * Integration tests for `applyToken` and friends. Each test boots a
 * fresh in-memory `WorkspaceDoc` (no IDB), attaches the scene store shim,
 * adds nodes + tokens, then asserts the actual binding entries written
 * AND the resolved values landing on the node properties.
 *
 * These are unit tests in the sense that they don't render React or hit
 * real persistence — but they do exercise the production wiring
 * (currentDoc + scene-store shim + engine writeResolvedValue) end-to-end
 * inside a single in-memory doc.
 */

const cleanups: Array<() => void> = [];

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

function makeSet(id: string, tokens: Record<string, Token>): TokenSet {
  return { id, name: id, tokens };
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

async function addToken(doc: WorkspaceDoc, setId: string, token: Token) {
  await doc.atomic('seed token', () => {
    if (!doc.tokenStore.getSet(setId)) {
      addTestSet(doc.tokenStore, makeSet(setId, {}));
    }
    setTestToken(doc.tokenStore, setId, token.name, token);
  });
}

async function applyComposite(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  nodeId: string,
  token: { readonly name: string; readonly type: Token['type'] },
): Promise<boolean> {
  const page = doc
    .getPages()
    .find((candidate) => candidate.sceneGraph === graph);
  const target = compositePropertySourceTargetForToken(token.type);
  if (!page || !target) return false;
  const result = await new WorkspaceActionRunner(doc).run(
    'Apply composite Property source',
    (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId },
        bindingTarget: target,
        authoredSource: `{${token.name}}`,
      }),
  );
  return result.ok && result.value.ok;
}

describe('applyToken — atomic color → fill paint', () => {
  it('binds resolved RGBA and clears the fill binding through its toggle lifecycle', async () => {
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
    await addToken(doc, 'colors', {
      name: 'brand.primary',
      type: 'color',
      value: { type: 'color', source: '#ff0000ff' } as Token['value'],
    });

    const ref = { name: 'brand.primary', type: 'color' } as const;
    expect(canApplyToken(node.id, ref)).toBe(true);
    expect(isTokenApplied(node.id, ref)).toBe(false);
    await doc.atomic('apply', () =>
      expect(
        applyToken(
          node.id,
          { name: 'brand.primary', type: 'color' },
          { tokenStore: doc.tokenStore },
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
    expect(isTokenApplied(node.id, ref)).toBe(true);
    await doc.atomic('remove', () => removeToken(node.id, ref));
    expect(isTokenApplied(node.id, ref)).toBe(false);
    expect(graph.getNode(node.id)!.components.valueSources).toBeUndefined();
  });
});

describe('applyToken — typography (composite fanout)', () => {
  it('binds 8 text fields and writes the resolved sub-values to each', async () => {
    const { doc, graph } = await setup();
    const node = createTestNode('text');
    await doc.atomic('add node', () => graph.addNode(node));

    // Seed a text run so addMark has a non-zero range to stamp.
    await seedTextRun(doc, graph, node.id);

    await addToken(doc, 'typo', {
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
      } as Token['value'],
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
    // undefined). The unit lands as `'px'` even when the token source was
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
    // values from tokens would silently fall through the switch.
    expect(marksByType.get('textCase')?.value).toBe('upper');
    expect(marksByType.get('textDecoration')?.value).toBe('none');
  });

  it('rejects typography and border tokens on a rect without text or strokes', async () => {
    const { doc, graph } = await setup();
    const rect = createTestNode('rect');
    await doc.atomic('add node', () => graph.addNode(rect));
    expect(canApplyToken(rect.id, { name: 'typo.x', type: 'typography' })).toBe(
      false,
    );
    expect(canApplyToken(rect.id, { name: 'b', type: 'stroke' })).toBe(false);
  });

  it('removeToken unbinds every sub-field', async () => {
    const { doc, graph } = await setup();
    const node = createTestNode('text');
    await doc.atomic('add node', () => graph.addNode(node));
    await addToken(doc, 'typo', {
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
      } as Token['value'],
    });
    const ref = { name: 't.x', type: 'typography' } as const;

    expect(await applyComposite(doc, graph, node.id, ref)).toBe(true);
    expect(isTokenApplied(node.id, ref)).toBe(true);

    await doc.atomic('remove', () => removeToken(node.id, ref));
    expect(isTokenApplied(node.id, ref)).toBe(false);
    expect(graph.getNode(node.id)!.components.valueSources).toBeUndefined();
  });
});

describe('applyToken — border (composite fanout to first stroke)', () => {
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
    await addToken(doc, 'borders', {
      name: 'border.thick',
      type: 'stroke',
      value: {
        type: 'stroke',
        parts: {
          color: '#ff0000ff',
          width: '4',
          style: 'solid',
        },
      } as Token['value'],
    });

    expect(
      await applyComposite(doc, graph, node.id, {
        name: 'border.thick',
        type: 'stroke',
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
});

describe('applyToken — shadow (composite fanout to first effect)', () => {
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
    await addToken(doc, 'shadows', {
      name: 'sh.lg',
      type: 'effect',
      value: {
        type: 'effect',
        parts: {
          type: 'dropShadow',
          x: '2',
          y: '6',
          radius: '12',
          spread: '1',
          color: '#00000066',
        },
      } as Token['value'],
    });

    expect(
      await applyComposite(doc, graph, node.id, {
        name: 'sh.lg',
        type: 'effect',
      }),
    ).toBe(true);

    const effect = graph.getNode(node.id)!.components.effects!
      .effects[0]! as BuiltinEffect;
    expect(effect.offset).toEqual({ x: 2, y: 6 });
    expect(effect.radius).toBe(12);
    expect(effect.spread).toBe(1);
    expect(effect.color).toEqual({ r: 0, g: 0, b: 0, a: 0.4 });
  });
});

describe('clearBindingAt — atomic single-target detach', () => {
  it('drops a single binding without needing token info', async () => {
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
    await addToken(doc, 'colors', {
      name: 'c.x',
      type: 'color',
      value: { type: 'color', source: '#000000ff' } as Token['value'],
    });
    await doc.atomic('apply', () =>
      applyToken(
        node.id,
        { name: 'c.x', type: 'color' },
        { tokenStore: doc.tokenStore },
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

// The Product apply path must write each resolved value and clear the whole fan-out.
describe('applyToken — stroke width fan-out', () => {
  it('writes and removes a distinct binding for each of two unstamped strokes', async () => {
    const { doc, graph } = await setup();
    // Two strokes with NO referenceId (fresh strokes, widths 1 and 3).
    const node = createNode('rect', {
      transform: { width: 100, x: 0, y: 0, height: 100, rotation: 0 },
      strokes: {
        strokes: [
          createDefaultStroke(),
          { ...createDefaultStroke(), weight: uniformValue(3) },
        ],
      },
    });
    await doc.atomic('add node', () => graph.addNode(node));

    await doc.atomic('seed var', () => {
      doc.tokenStore.addSet({ id: 'b', name: 'b', tokens: {} });
      setTestToken(doc.tokenStore, 'b', 'border.w', {
        name: 'border.w',
        type: 'strokeWidth',
        value: { type: 'strokeWidth', source: '5' } as Token['value'],
      });
    });

    const ref = { name: 'border.w', type: 'strokeWidth' } as const;
    await doc.atomic('bind', () =>
      expect(applyToken(node.id, ref, { tokenStore: doc.tokenStore })).toBe(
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
    expect(asPureReference(sources[`stroke:${ref0}:width`]?.source ?? '')).toBe(
      'border.w',
    );
    expect(asPureReference(sources[`stroke:${ref1}:width`]?.source ?? '')).toBe(
      'border.w',
    );

    // Toggle predicate sees BOTH slots bound → "applied".
    expect(isTokenApplied(node.id, ref)).toBe(true);

    await doc.atomic('unbind', () => removeToken(node.id, ref));
    expect(isTokenApplied(node.id, ref)).toBe(false);
    expect(graph.getNode(node.id)!.components.valueSources).toBeUndefined();
  });
});
