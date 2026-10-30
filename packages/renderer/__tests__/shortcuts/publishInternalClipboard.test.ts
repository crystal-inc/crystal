import { afterEach, describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  captureInternalClipboard,
  getInternalClipboardSnapshot,
  publishInternalClipboard,
  setInternalClipboard,
} from '../../src/shortcuts/actions';

afterEach(() => setInternalClipboard([]));

describe('publishInternalClipboard', () => {
  it('publishes externally built subtrees with their transfer', () => {
    const node = createTestNode('rect');
    publishInternalClipboard(
      [
        {
          kind: 'subtree',
          destinationParentId: null,
          rootId: node.id,
          nodes: [node],
        },
      ],
      'T',
    );
    expect(getInternalClipboardSnapshot()).toEqual({
      items: [expect.objectContaining({ rootId: node.id })],
      transfer: 'T',
    });
  });

  it('rejects a subtree whose root is not its first node and keeps the prior clipboard', () => {
    const a = createTestNode('rect');
    const b = createTestNode('rect');
    publishInternalClipboard([
      { kind: 'subtree', destinationParentId: null, rootId: a.id, nodes: [a] },
    ]);
    const prior = getInternalClipboardSnapshot();
    expect(() =>
      publishInternalClipboard([
        {
          kind: 'subtree',
          destinationParentId: null,
          rootId: b.id,
          nodes: [a, b],
        },
      ]),
    ).toThrow();
    expect(getInternalClipboardSnapshot()).toBe(prior);
  });
  it('rejects imported companions before their primary root and keeps the prior clipboard', () => {
    const website = createTestNode('frame');
    const definitions = createTestNode('frame');
    publishInternalClipboard([
      {
        kind: 'subtree',
        destinationParentId: null,
        rootId: website.id,
        nodes: [website],
      },
    ]);
    const prior = getInternalClipboardSnapshot();
    expect(() =>
      publishInternalClipboard([
        {
          kind: 'subtree',
          destinationParentId: null,
          rootId: definitions.id,
          nodes: [definitions],
          companionOfRootId: website.id,
        },
        {
          kind: 'subtree',
          destinationParentId: null,
          rootId: website.id,
          nodes: [website],
        },
      ]),
    ).toThrow('must follow its primary root');
    expect(getInternalClipboardSnapshot()).toBe(prior);
  });
});

it('captures sibling definitions and instances as one independently connected forest', () => {
  const graph = createStandaloneSceneGraph();
  const website = createTestNode('frame');
  const family = createTestNode('frame', {
    componentSet: { defaultVariantId: 'pending', variantAxes: [] },
  });
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  const instance = createTestNode('frame', {
    instance: { componentSetId: family.id, variantId: variant.id },
  });
  graph.addNode(website);
  graph.addNode(family);
  graph.addNode(variant, family.id);
  graph.addNode(instance, website.id);
  graph.updateComponent(family.id, 'componentSet', {
    defaultVariantId: variant.id,
    variantAxes: [],
  });
  const sources = new Map<string, string>();

  captureInternalClipboard(graph, [website.id, family.id], (_items, ids) => {
    for (const [copy, source] of ids) sources.set(copy, source);
  });

  const items = getInternalClipboardSnapshot().items;
  const copied = items.flatMap((item) =>
    item.kind === 'subtree' ? item.nodes : [],
  );
  const copyOf = (id: string) =>
    copied.find((node) => sources.get(node.id) === id)!;
  expect(copyOf(instance.id).components.instance).toEqual({
    componentSetId: copyOf(family.id).id,
    variantId: copyOf(variant.id).id,
  });
  expect(copyOf(family.id).components.componentSet!.defaultVariantId).toBe(
    copyOf(variant.id).id,
  );
  expect(copyOf(instance.id).parentId).toBe(copyOf(website.id).id);
  expect(copied.every((node) => sources.has(node.id))).toBe(true);
});

it('copies a mixed ancestor selection once while retaining unrelated roots in selection order', () => {
  const graph = createStandaloneSceneGraph();
  const parent = createTestNode('frame');
  const child = createTestNode('frame');
  const leaf = createTestNode('rect');
  const sibling = createTestNode('rect');
  graph.addNode(parent);
  graph.addNode(child, parent.id);
  graph.addNode(leaf, child.id);
  graph.addNode(sibling);

  captureInternalClipboard(graph, [child.id, sibling.id, parent.id, parent.id]);

  const items = getInternalClipboardSnapshot().items;
  expect(items.map((item) => item.kind === 'subtree' && item.sourceId)).toEqual(
    [sibling.id, parent.id],
  );
  const copied = items.flatMap((item) =>
    item.kind === 'subtree' ? item.nodes : [],
  );
  expect(copied).toHaveLength(4);
  expect(new Set(copied.map((node) => node.id)).size).toBe(4);
});

it('deduplicates a standalone variant selection while preserving paste-as-instance semantics', () => {
  const graph = createStandaloneSceneGraph();
  const family = createTestNode('frame', {
    componentSet: { defaultVariantId: 'pending', variantAxes: [] },
  });
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  graph.addNode(family);
  graph.addNode(variant, family.id);
  graph.updateComponent(family.id, 'componentSet', {
    defaultVariantId: variant.id,
  });

  captureInternalClipboard(graph, [variant.id, variant.id]);

  expect(getInternalClipboardSnapshot().items).toEqual([
    { kind: 'variant', componentSetId: family.id, variantId: variant.id },
  ]);
});
