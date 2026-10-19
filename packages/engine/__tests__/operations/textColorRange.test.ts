import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  captureTextColorRange,
  createStandaloneTextFragment,
  hydrateTextFragment,
  resolvePinnedTextColorRange,
  textColorRangeIdentity,
  textFragmentToPmJson,
} from '../../src/nodes';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '../../src/serialization';
import {
  bindingTargetKey,
  parseBindingTargetKey,
  writeResolvedValue,
} from '../../src/tokens';
import { planEditIntent } from '../../src/operations';
import {
  componentLayerId,
  materializeInstancePropertyOverrides,
  setInstancePropertyOverride,
  type ComponentIndexReader,
} from '../../src/scene';

const components: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

describe('semantic text color ranges', () => {
  it('composes a bound middle range after an instance text content override', () => {
    const node = createTestNode('text');
    node.components.text!.doc = createStandaloneTextFragment({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'source',
              marks: [{ type: 'color', attrs: { value: '#ff0000' } }],
            },
          ],
        },
      ],
    });
    const layerPath = [componentLayerId('label')];
    const content = setInstancePropertyOverride([], {
      layerPath,
      property: { kind: 'text-field', field: 'content' },
      value: { kind: 'value', value: 'HELLOWORLD' },
    });
    const overrides = setInstancePropertyOverride(content, {
      layerPath,
      property: {
        kind: 'text-field',
        field: 'color',
        range: { from: 3, to: 7 },
      },
      value: {
        kind: 'value',
        value: { r: 0, g: 1, b: 0, a: 1 },
        valueSource: { source: '{brand.green}' },
      },
    });
    const effective = materializeInstancePropertyOverrides(
      node,
      layerPath,
      overrides,
    );
    expect(
      textFragmentToPmJson(effective.components.text!.doc).content![0]!.content,
    ).toEqual([
      {
        type: 'text',
        text: 'HE',
        marks: [{ type: 'color', attrs: { value: '#ff0000', tokenRef: null } }],
      },
      {
        type: 'text',
        text: 'LLOW',
        marks: [
          {
            type: 'color',
            attrs: { value: '#00ff00ff', tokenRef: 'brand.green' },
          },
        ],
      },
      {
        type: 'text',
        text: 'ORLD',
        marks: [{ type: 'color', attrs: { value: '#ff0000', tokenRef: null } }],
      },
    ]);
  });
  it('refuses an active pin whose original paragraph was removed', () => {
    const doc = createStandaloneTextFragment({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'old' }] },
      ],
    });
    const range = captureTextColorRange(doc, { from: 1, to: 4 });
    doc.delete(0, doc.length);
    hydrateTextFragment(doc, {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'new' }] },
      ],
    });
    expect(resolvePinnedTextColorRange(doc, range)).toBeNull();
  });

  it('keeps a portable range source executable after a native snapshot recreates CRDT ids', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('text');
    node.components.text!.doc = createStandaloneTextFragment({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'red',
              marks: [
                {
                  type: 'color',
                  attrs: { value: '#ff0000', tokenRef: 'brand.red' },
                },
              ],
            },
            {
              type: 'text',
              text: 'blue',
              marks: [{ type: 'color', attrs: { value: '#0000ff' } }],
            },
          ],
        },
      ],
    });
    graph.addNode(node);
    const range = captureTextColorRange(
      graph.getNode(node.id)!.components.text!.doc,
      { from: 1, to: 4 },
    );
    const key = bindingTargetKey({ kind: 'text', field: 'color', range });
    graph.updateComponent(node.id, 'valueSources', {
      sources: { [key]: { source: '{brand.red}' } },
    });
    const imported = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, [node.id]),
    );
    writeResolvedValue(
      imported,
      node.id,
      parseBindingTargetKey(key),
      { type: 'color', rgba: { r: 0, g: 1, b: 0, a: 1 } },
      16,
      'brand.red',
    );
    expect(
      textFragmentToPmJson(imported.getNode(node.id)!.components.text!.doc)
        .content![0]!.content,
    ).toEqual([
      {
        type: 'text',
        text: 'red',
        marks: [
          {
            type: 'color',
            attrs: { value: '#00ff00ff', tokenRef: 'brand.red' },
          },
        ],
      },
      {
        type: 'text',
        text: 'blue',
        marks: [{ type: 'color', attrs: { value: '#0000ff', tokenRef: null } }],
      },
    ]);
  });
  it('rehydrates portable color bindings onto fresh anchors and keeps snapshot identity stable', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('text');
    node.components.text!.doc = createStandaloneTextFragment({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'redblue',
              marks: [{ type: 'color', attrs: { value: '#ff0000' } }],
            },
          ],
        },
      ],
    });
    graph.addNode(node);
    const range = captureTextColorRange(
      graph.getNode(node.id)!.components.text!.doc,
      { from: 1, to: 4 },
    );
    graph.updateComponent(node.id, 'valueSources', {
      sources: {
        [bindingTargetKey({ kind: 'text', field: 'color', range })]: {
          source: '{brand.red}',
        },
      },
    });
    const originalParagraph = graph
      .getNode(node.id)!
      .components.text!.doc.get(0);
    if (!(originalParagraph instanceof Y.XmlElement))
      throw new Error('Expected a paragraph');
    const originalText = originalParagraph.get(0);
    if (!(originalText instanceof Y.XmlText))
      throw new Error('Expected a text run');
    graph.batchUpdate(() => originalText.insert(0, 'P'));
    const snapshot = encodeNativeSceneSnapshot(graph, [node.id]);
    const portableKey = Object.keys(
      snapshot.nodes[0]!.components.valueSources!.sources,
    )[0]!;
    expect(parseBindingTargetKey(portableKey)).toMatchObject({
      range: { from: 2, to: 5 },
    });
    expect(portableKey).not.toContain('anchor');
    const imported = decodeNativeSceneSnapshot(snapshot);
    expect(encodeNativeSceneSnapshot(imported, [node.id])).toEqual(snapshot);
    const key = Object.keys(
      imported.getNode(node.id)!.components.valueSources!.sources,
    )[0]!;
    const binding = parseBindingTargetKey(key);
    expect(
      binding.kind === 'text' &&
        binding.field === 'color' &&
        binding.range?.anchor,
    ).toBeTruthy();
    const live = imported.getNode(node.id)!.components.text!.doc;
    const paragraph = live.get(0);
    if (!(paragraph instanceof Y.XmlElement))
      throw new Error('Expected a paragraph');
    const text = paragraph.get(0);
    if (!(text instanceof Y.XmlText)) throw new Error('Expected a text run');
    imported.batchUpdate(() => text.insert(0, 'X'));
    writeResolvedValue(
      imported,
      node.id,
      binding,
      { type: 'color', rgba: { r: 0, g: 1, b: 0, a: 1 } },
      16,
      'brand.red',
    );
    expect(
      textFragmentToPmJson(live).content![0]!.content!.map(
        (run: {
          text: string;
          marks?: { type: string; attrs: { value?: unknown } }[];
        }) => ({
          text: run.text,
          color: run.marks?.find((mark) => mark.type === 'color')?.attrs.value,
        }),
      ),
    ).toEqual([
      { text: 'XP', color: undefined },
      { text: 'red', color: '#00ff00ff' },
      { text: 'blue', color: '#ff0000' },
    ]);
  });
  it('keeps an instance range anchored to the same text after an insertion into its component source', () => {
    const node = createTestNode('text');
    node.components.text!.doc = createStandaloneTextFragment({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'red',
              marks: [{ type: 'color', attrs: { value: '#ff0000' } }],
            },
            {
              type: 'text',
              text: 'blue',
              marks: [{ type: 'color', attrs: { value: '#0000ff' } }],
            },
          ],
        },
      ],
    });
    const range = captureTextColorRange(node.components.text!.doc, {
      from: 1,
      to: 4,
    });
    const layerPath = [componentLayerId('label')];
    const overrides = setInstancePropertyOverride([], {
      layerPath,
      property: { kind: 'text-field', field: 'color', range },
      value: { kind: 'value', value: { r: 0, g: 1, b: 0, a: 1 } },
    });
    materializeInstancePropertyOverrides(node, layerPath, overrides);
    const paragraph = node.components.text!.doc.get(0) as Y.XmlElement;
    const text = paragraph.get(0) as Y.XmlText;
    text.insert(0, 'X', { color: { value: '#0000ff', tokenRef: null } });
    const recaptured = captureTextColorRange(node.components.text!.doc, {
      from: 2,
      to: 5,
    });
    expect(textColorRangeIdentity(recaptured)).toBe(
      textColorRangeIdentity(range),
    );
    const effective = materializeInstancePropertyOverrides(
      node,
      layerPath,
      overrides,
    );
    expect(
      textFragmentToPmJson(effective.components.text!.doc).content![0]!.content,
    ).toEqual([
      {
        type: 'text',
        text: 'X',
        marks: [{ type: 'color', attrs: { value: '#0000ff', tokenRef: null } }],
      },
      {
        type: 'text',
        text: 'red',
        marks: [
          { type: 'color', attrs: { value: '#00ff00ff', tokenRef: null } },
        ],
      },
      {
        type: 'text',
        text: 'blue',
        marks: [{ type: 'color', attrs: { value: '#0000ff', tokenRef: null } }],
      },
    ]);
  });
  it('replaces overlapping instance ranges without allowing an older wider override to repaint the edit', () => {
    const node = createTestNode('text');
    node.components.text!.doc = createStandaloneTextFragment({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'red',
              marks: [{ type: 'color', attrs: { value: '#ff0000' } }],
            },
            {
              type: 'text',
              text: 'blue',
              marks: [{ type: 'color', attrs: { value: '#0000ff' } }],
            },
          ],
        },
      ],
    });
    const layerPath = [componentLayerId('label')];
    const wider = setInstancePropertyOverride([], {
      layerPath,
      property: {
        kind: 'text-field',
        field: 'color',
        range: { from: 1, to: 4 },
      },
      value: { kind: 'value', value: { r: 0, g: 1, b: 0, a: 1 } },
    });
    const overrides = setInstancePropertyOverride(wider, {
      layerPath,
      property: {
        kind: 'text-field',
        field: 'color',
        range: { from: 1, to: 3 },
      },
      value: { kind: 'value', value: { r: 1, g: 1, b: 0, a: 1 } },
    });
    const effective = materializeInstancePropertyOverrides(
      node,
      layerPath,
      overrides,
    );
    expect(
      textFragmentToPmJson(effective.components.text!.doc).content![0]!.content,
    ).toEqual([
      {
        type: 'text',
        text: 're',
        marks: [
          { type: 'color', attrs: { value: '#ffff00ff', tokenRef: null } },
        ],
      },
      {
        type: 'text',
        text: 'd',
        marks: [
          { type: 'color', attrs: { value: '#00ff00ff', tokenRef: null } },
        ],
      },
      {
        type: 'text',
        text: 'blue',
        marks: [{ type: 'color', attrs: { value: '#0000ff', tokenRef: null } }],
      },
    ]);
  });
  it('treats an unchanged color as a no-op without dropping its token ownership', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('text');
    node.components.text!.doc = createStandaloneTextFragment({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'red',
              marks: [
                {
                  type: 'color',
                  attrs: { value: '#FF0000', tokenRef: 'brand.red' },
                },
              ],
            },
          ],
        },
      ],
    });
    graph.addNode(node);
    const result = planEditIntent(
      { pageId: 'page', graph, components },
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: node.id },
        property: {
          kind: 'text-field',
          field: 'color',
          range: { from: 1, to: 4 },
        },
        value: { r: 1, g: 0, b: 0, a: 1 },
      },
    );
    expect(result).toEqual({
      ok: true,
      decision: { enabled: true },
      plan: null,
    });
  });
  it('edits only the addressed run and preserves its typography and neighbouring colors', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('text', {
      text: {
        ...createTestNode('text').components.text!,
        doc: createStandaloneTextFragment({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'red',
                  marks: [
                    {
                      type: 'color',
                      attrs: { value: '#ff0000', tokenRef: 'brand.red' },
                    },
                    { type: 'fontSize', attrs: { value: 20 } },
                  ],
                },
                {
                  type: 'text',
                  text: 'blue',
                  marks: [{ type: 'color', attrs: { value: '#0000ff' } }],
                },
              ],
            },
          ],
        }),
      },
    });
    graph.addNode(node);
    const result = planEditIntent(
      { pageId: 'page', graph, components },
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: node.id },
        property: {
          kind: 'text-field',
          field: 'color',
          range: { from: 1, to: 4 },
        },
        value: { r: 0, g: 1, b: 0, a: 1 },
      },
    );
    if (!result.ok || !result.plan) throw new Error('expected range edit');
    const text = textFragmentToPmJson(
      result.plan.effectiveNode.components.text!.doc,
    );
    expect(text.content![0]!.content).toEqual([
      {
        type: 'text',
        text: 'red',
        marks: [
          { type: 'fontSize', attrs: { value: 20, tokenRef: null } },
          { type: 'color', attrs: { value: '#00ff00ff', tokenRef: null } },
        ],
      },
      {
        type: 'text',
        text: 'blue',
        marks: [{ type: 'color', attrs: { value: '#0000ff', tokenRef: null } }],
      },
    ]);
  });
});
