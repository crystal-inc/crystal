import { cssToRgba, type Fill } from '@repo/paint';
function fills(css: string): Fill[] {
  return [
    {
      referenceId: 'text-fill',
      paint: { type: 'solid', color: cssToRgba(css)! },
      opacity: 1,
      visible: true,
    },
  ];
}
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  captureTextRange,
  createStandaloneTextFragment,
  hydrateTextFragment,
  resolvePinnedTextRange,
  textRangeIdentity,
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
import { resolveEditDecision } from '../../src/nodes/propertySchema/accessors';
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

describe('semantic text fill ranges', () => {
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
              marks: [{ type: 'fills', attrs: { value: fills('#ff0000') } }],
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
        kind: 'collection-item-field',
        component: 'fills',
        itemId: 'text-fill',
        field: 'paint',
        range: { from: 3, to: 7 },
      },
      value: {
        kind: 'value',
        value: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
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
        marks: [
          { type: 'fills', attrs: { value: fills('#ff0000'), tokenRef: null } },
        ],
      },
      {
        type: 'text',
        text: 'LLOW',
        marks: [
          {
            type: 'fills',
            attrs: { value: fills('#00ff00ff'), tokenRef: null },
          },
        ],
      },
      {
        type: 'text',
        text: 'ORLD',
        marks: [
          { type: 'fills', attrs: { value: fills('#ff0000'), tokenRef: null } },
        ],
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
    const range = captureTextRange(doc, { from: 1, to: 4 });
    doc.delete(0, doc.length);
    hydrateTextFragment(doc, {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'new' }] },
      ],
    });
    expect(resolvePinnedTextRange(doc, range)).toBeNull();
  });

  it('uses a stable range baseline without reviving deleted paragraphs in detached targets', () => {
    const text = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'old',
              marks: [{ type: 'fills', attrs: { value: fills('#ff0000') } }],
            },
          ],
        },
      ],
    };
    const reference = createStandaloneTextFragment(text);
    const range = captureTextRange(reference, { from: 1, to: 4 });
    const node = createTestNode('text');
    node.components.text!.doc = createStandaloneTextFragment(text);
    const property = {
      kind: 'collection-item-field',
      component: 'fills',
      itemId: 'text-fill',
      field: 'paint',
      range,
    } as const;
    const targets = [
      { kind: 'node', nodeId: node.id } as const,
      {
        kind: 'instance-layer',
        instanceId: 'instance',
        layerPath: [componentLayerId('label')],
      } as const,
    ];
    for (const target of targets) {
      expect(
        resolveEditDecision({
          property,
          targets: [{ target, node, textRangeReference: reference }],
        }),
      ).toEqual({ enabled: true });
    }
    reference.delete(0, reference.length);
    node.components.text!.doc = createStandaloneTextFragment({
      type: 'doc',
      content: [{ type: 'paragraph' }],
    });
    expect(resolvePinnedTextRange(reference, range)).toBeNull();
    for (const target of targets) {
      expect(
        resolveEditDecision({
          property,
          targets: [{ target, node, textRangeReference: reference }],
        }),
      ).toEqual({ enabled: false, reason: 'unsupported' });
    }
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
                  type: 'fills',
                  attrs: { value: fills('#ff0000'), tokenRef: null },
                },
              ],
            },
            {
              type: 'text',
              text: 'blue',
              marks: [{ type: 'fills', attrs: { value: fills('#0000ff') } }],
            },
          ],
        },
      ],
    });
    graph.addNode(node);
    const range = captureTextRange(
      graph.getNode(node.id)!.components.text!.doc,
      { from: 1, to: 4 },
    );
    const key = bindingTargetKey({
      kind: 'fill',
      fillKey: 'text-fill',
      field: 'paint',
      range,
    });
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
            type: 'fills',
            attrs: { value: fills('#00ff00ff'), tokenRef: null },
          },
        ],
      },
      {
        type: 'text',
        text: 'blue',
        marks: [
          { type: 'fills', attrs: { value: fills('#0000ff'), tokenRef: null } },
        ],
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
              marks: [{ type: 'fills', attrs: { value: fills('#ff0000') } }],
            },
          ],
        },
      ],
    });
    graph.addNode(node);
    const range = captureTextRange(
      graph.getNode(node.id)!.components.text!.doc,
      { from: 1, to: 4 },
    );
    graph.updateComponent(node.id, 'valueSources', {
      sources: {
        [bindingTargetKey({
          kind: 'fill',
          fillKey: 'text-fill',
          field: 'paint',
          range,
        })]: {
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
      binding.kind === 'fill' &&
        binding.field === 'paint' &&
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
          fills: run.marks?.find((mark) => mark.type === 'fills')?.attrs.value,
        }),
      ),
    ).toEqual([
      { text: 'XP', fills: undefined },
      { text: 'red', fills: fills('#00ff00ff') },
      { text: 'blue', fills: fills('#ff0000') },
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
              marks: [{ type: 'fills', attrs: { value: fills('#ff0000') } }],
            },
            {
              type: 'text',
              text: 'blue',
              marks: [{ type: 'fills', attrs: { value: fills('#0000ff') } }],
            },
          ],
        },
      ],
    });
    const range = captureTextRange(node.components.text!.doc, {
      from: 1,
      to: 4,
    });
    const layerPath = [componentLayerId('label')];
    const overrides = setInstancePropertyOverride([], {
      layerPath,
      property: { kind: 'text-field', field: 'fills', range },
      value: {
        kind: 'value',
        value: [
          {
            referenceId: 'text-fill',
            paint: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    materializeInstancePropertyOverrides(node, layerPath, overrides);
    const paragraph = node.components.text!.doc.get(0) as Y.XmlElement;
    const text = paragraph.get(0) as Y.XmlText;
    text.insert(0, 'X', { fills: { value: fills('#0000ff'), tokenRef: null } });
    const recaptured = captureTextRange(node.components.text!.doc, {
      from: 2,
      to: 5,
    });
    expect(textRangeIdentity(recaptured)).toBe(textRangeIdentity(range));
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
        marks: [
          { type: 'fills', attrs: { value: fills('#0000ff'), tokenRef: null } },
        ],
      },
      {
        type: 'text',
        text: 'red',
        marks: [
          {
            type: 'fills',
            attrs: { value: fills('#00ff00ff'), tokenRef: null },
          },
        ],
      },
      {
        type: 'text',
        text: 'blue',
        marks: [
          { type: 'fills', attrs: { value: fills('#0000ff'), tokenRef: null } },
        ],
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
              marks: [{ type: 'fills', attrs: { value: fills('#ff0000') } }],
            },
            {
              type: 'text',
              text: 'blue',
              marks: [{ type: 'fills', attrs: { value: fills('#0000ff') } }],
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
        field: 'fills',
        range: { from: 1, to: 4 },
      },
      value: {
        kind: 'value',
        value: [
          {
            referenceId: 'text-fill',
            paint: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    const overrides = setInstancePropertyOverride(wider, {
      layerPath,
      property: {
        kind: 'text-field',
        field: 'fills',
        range: { from: 1, to: 3 },
      },
      value: {
        kind: 'value',
        value: [
          {
            referenceId: 'text-fill',
            paint: { type: 'solid', color: { r: 1, g: 1, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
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
        text: 're',
        marks: [
          {
            type: 'fills',
            attrs: { value: fills('#ffff00ff'), tokenRef: null },
          },
        ],
      },
      {
        type: 'text',
        text: 'd',
        marks: [
          {
            type: 'fills',
            attrs: { value: fills('#00ff00ff'), tokenRef: null },
          },
        ],
      },
      {
        type: 'text',
        text: 'blue',
        marks: [
          { type: 'fills', attrs: { value: fills('#0000ff'), tokenRef: null } },
        ],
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
                  type: 'fills',
                  attrs: { value: fills('#FF0000'), tokenRef: null },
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
          field: 'fills',
          range: { from: 1, to: 4 },
        },
        value: [
          {
            referenceId: 'text-fill',
            paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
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
                      type: 'fills',
                      attrs: { value: fills('#ff0000'), tokenRef: null },
                    },
                    { type: 'fontSize', attrs: { value: 20 } },
                  ],
                },
                {
                  type: 'text',
                  text: 'blue',
                  marks: [
                    { type: 'fills', attrs: { value: fills('#0000ff') } },
                  ],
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
          field: 'fills',
          range: { from: 1, to: 4 },
        },
        value: [
          {
            referenceId: 'text-fill',
            paint: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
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
          {
            type: 'fills',
            attrs: { value: fills('#00ff00ff'), tokenRef: null },
          },
        ],
      },
      {
        type: 'text',
        text: 'blue',
        marks: [
          { type: 'fills', attrs: { value: fills('#0000ff'), tokenRef: null } },
        ],
      },
    ]);
  });
});

it('preserves unrelated fill and opacity token ownership through an aggregate range paint edit', () => {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('text');
  node.components.fills = {
    fills: [
      ...fills('#ff0000'),
      { ...fills('#0000ff')[0]!, referenceId: 'second' },
    ],
  };
  node.components.text!.doc = createStandaloneTextFragment({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'abc' }] }],
  });
  node.components.valueSources = {
    sources: {
      [bindingTargetKey({
        kind: 'fill',
        fillKey: 'text-fill',
        field: 'opacity',
      })]: { source: '{opacity}' },
      [bindingTargetKey({ kind: 'fill', fillKey: 'second', field: 'paint' })]: {
        source: '{blue}',
      },
    },
  };
  graph.addNode(node);
  const next = [
    ...fills('#00ff00'),
    { ...fills('#0000ff')[0]!, referenceId: 'second' },
  ];
  const result = planEditIntent(
    { pageId: 'page', graph, components },
    {
      kind: 'set-property',
      target: { kind: 'node', nodeId: node.id },
      property: {
        kind: 'text-field',
        field: 'fills',
        range: { from: 1, to: 3 },
      },
      value: next,
    },
  );
  if (!result.ok || !result.plan) throw new Error('expected Fill edit');
  const sources = result.plan.effectiveNode.components.valueSources!.sources;
  const targets = Object.keys(sources).map(parseBindingTargetKey);
  expect(targets).toContainEqual(
    expect.objectContaining({
      kind: 'fill',
      fillKey: 'text-fill',
      field: 'opacity',
      range: expect.objectContaining({ from: 1, to: 3 }),
    }),
  );
  expect(targets).toContainEqual(
    expect.objectContaining({
      kind: 'fill',
      fillKey: 'second',
      field: 'paint',
      range: expect.objectContaining({ from: 1, to: 3 }),
    }),
  );
  expect(targets).toContainEqual({
    kind: 'fill',
    fillKey: 'text-fill',
    field: 'opacity',
  });
});

it('whole Fill editing updates node defaults and removes range overrides even when all visible text already matches', () => {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('text');
  node.components.fills = { fills: fills('#000000') };
  node.components.text!.doc = createStandaloneTextFragment({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'red',
            marks: [{ type: 'fills', attrs: { value: fills('#ff0000') } }],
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
      property: { kind: 'text-field', field: 'fills' },
      value: fills('#ff0000'),
    },
  );
  if (!result.ok || !result.plan) throw new Error('expected whole Fill edit');
  expect(result.plan.effectiveNode.components.fills?.fills).toEqual(
    fills('#ff0000'),
  );
  const json = textFragmentToPmJson(
    result.plan.effectiveNode.components.text!.doc,
  );
  expect(json.content![0]!.content![0]!.marks).toBeUndefined();
});

it('default Fill token refresh preserves explicit range fills', () => {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('text');
  node.components.fills = { fills: fills('#000000') };
  node.components.text!.doc = createStandaloneTextFragment({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'red',
            marks: [{ type: 'fills', attrs: { value: fills('#ff0000') } }],
          },
          { type: 'text', text: 'default' },
        ],
      },
    ],
  });
  graph.addNode(node);
  writeResolvedValue(
    graph,
    node.id,
    { kind: 'fill', fillKey: 'text-fill', field: 'paint' },
    { type: 'color', rgba: { r: 0, g: 1, b: 0, a: 1 } },
  );
  expect(graph.getNode(node.id)!.components.fills!.fills).toEqual(
    fills('#00ff00'),
  );
  expect(
    textFragmentToPmJson(graph.getNode(node.id)!.components.text!.doc)
      .content![0]!.content![0]!.marks![0]!.attrs!.value,
  ).toEqual(fills('#ff0000'));
});

it('retains unchanged item bindings when adding a Fill and removes only the deleted item bindings', () => {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('text');
  node.components.fills = {
    fills: [
      fills('#ff0000')[0]!,
      { ...fills('#0000ff')[0]!, referenceId: 'second' },
    ],
  };
  node.components.valueSources = {
    sources: {
      'fill:text-fill:opacity': { source: '{opacity}' },
      'fill:second:paint': { source: '{blue}' },
    },
  };
  graph.addNode(node);
  const added = planEditIntent(
    { pageId: 'page', graph, components },
    {
      kind: 'set-property',
      target: { kind: 'node', nodeId: node.id },
      property: { kind: 'text-field', field: 'fills' },
      value: [
        ...node.components.fills.fills,
        { ...fills('#00ff00')[0]!, referenceId: 'third' },
      ],
    },
  );
  if (!added.ok || !added.plan) throw new Error('expected add');
  expect(added.plan.effectiveNode.components.valueSources).toEqual(
    node.components.valueSources,
  );
  const removed = planEditIntent(
    { pageId: 'page', graph, components },
    {
      kind: 'set-property',
      target: { kind: 'node', nodeId: node.id },
      property: { kind: 'text-field', field: 'fills' },
      value: fills('#ff0000'),
    },
  );
  if (!removed.ok || !removed.plan) throw new Error('expected remove');
  expect(removed.plan.effectiveNode.components.valueSources).toEqual({
    sources: { 'fill:text-fill:opacity': { source: '{opacity}' } },
  });
});

it('clears only the scoped inherited paint source while retaining other inherited token fields', () => {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('text');
  node.components.fills = { fills: fills('#ff0000') };
  node.components.text!.doc = createStandaloneTextFragment({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'abcd' }] }],
  });
  node.components.valueSources = {
    sources: {
      'fill:text-fill:paint': { source: '{red}' },
      'fill:text-fill:opacity': { source: '{opacity}' },
    },
  };
  graph.addNode(node);
  const result = planEditIntent(
    { pageId: 'page', graph, components },
    {
      kind: 'clear-binding',
      target: { kind: 'node', nodeId: node.id },
      binding: {
        kind: 'fill',
        fillKey: 'text-fill',
        field: 'paint',
        range: { from: 1, to: 3 },
      },
    },
  );
  if (!result.ok || !result.plan)
    throw new Error('expected scoped token detach');
  const sources = result.plan.effectiveNode.components.valueSources!.sources;
  const scoped = Object.keys(sources)
    .map(parseBindingTargetKey)
    .filter(
      (binding) => binding.kind === 'fill' && binding.range !== undefined,
    );
  expect(scoped).toHaveLength(1);
  expect(scoped[0]).toMatchObject({
    field: 'opacity',
    range: { from: 1, to: 3 },
  });
  expect(
    textFragmentToPmJson(result.plan.effectiveNode.components.text!.doc)
      .content![0]!.content![0]!.marks![0]!.attrs!.value,
  ).toEqual(fills('#ff0000'));
});

it('replaces a source in the middle of a wider binding without retaining overlapping token ownership', () => {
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
            text: 'abcd',
            marks: [{ type: 'fills', attrs: { value: fills('#ff0000') } }],
          },
        ],
      },
    ],
  });
  node.components.valueSources = {
    sources: {
      [bindingTargetKey({
        kind: 'fill',
        fillKey: 'text-fill',
        field: 'paint',
        range: { from: 1, to: 5 },
      })]: { source: '{red}' },
    },
  };
  graph.addNode(node);
  const result = planEditIntent(
    { pageId: 'page', graph, components },
    {
      kind: 'set-binding-source',
      target: { kind: 'node', nodeId: node.id },
      binding: {
        kind: 'fill',
        fillKey: 'text-fill',
        field: 'paint',
        range: { from: 2, to: 4 },
      },
      source: { source: '{other.red}' },
    },
  );
  if (!result.ok || !result.plan)
    throw new Error('expected scoped source replacement');
  const scopes = Object.entries(
    result.plan.effectiveNode.components.valueSources!.sources,
  ).map(([key, source]) => ({
    range: parseBindingTargetKey(key),
    source: source.source,
  }));
  expect(scopes).toHaveLength(3);
  expect(
    scopes
      .filter((scope) => scope.source === '{red}')
      .map((scope) =>
        'range' in scope.range
          ? [scope.range.range!.from, scope.range.range!.to]
          : undefined,
      ),
  ).toEqual(
    expect.arrayContaining([
      [1, 2],
      [4, 5],
    ]),
  );
});

it('keeps inherited opacity token refresh executable after direct range paint materialization', () => {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('text');
  node.components.fills = { fills: fills('#ff0000') };
  node.components.text!.doc = createStandaloneTextFragment({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'abcd' }] }],
  });
  node.components.valueSources = {
    sources: { 'fill:text-fill:opacity': { source: '{opacity}' } },
  };
  graph.addNode(node);
  writeResolvedValue(
    graph,
    node.id,
    {
      kind: 'fill',
      fillKey: 'text-fill',
      field: 'paint',
      range: { from: 1, to: 3 },
    },
    { type: 'color', rgba: { r: 0, g: 1, b: 0, a: 1 } },
  );
  const rangedOpacity = Object.keys(
    graph.getNode(node.id)!.components.valueSources!.sources,
  )
    .map(parseBindingTargetKey)
    .find(
      (binding) =>
        binding.kind === 'fill' &&
        binding.field === 'opacity' &&
        binding.range !== undefined,
    );
  expect(rangedOpacity).toBeDefined();
  writeResolvedValue(graph, node.id, rangedOpacity!, {
    type: 'dimension',
    value: 0.25,
    unit: null,
  });
  expect(
    textFragmentToPmJson(graph.getNode(node.id)!.components.text!.doc)
      .content![0]!.content![0]!.marks![0]!.attrs!.value,
  ).toEqual([{ ...fills('#00ff00')[0]!, opacity: 0.25 }]);
});
