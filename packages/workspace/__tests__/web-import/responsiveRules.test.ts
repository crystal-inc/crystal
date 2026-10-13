import { expect, it } from 'vitest';
import type {
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import {
  canonicalizeFlexState,
  createAuthoredFlexState,
  resolveFlexLayout,
} from '@repo/engine/layout';
import { textFragmentToPmJson } from '@repo/engine/nodes';
import { convertWebLayers } from '../../src/web-import/convertWebLayers';

const child = (name: string, x: number, width: number): WebImportLayerNode => ({
  kind: 'rect',
  name,
  rect: { x, y: 0, width, height: 40 },
  opacity: 1,
  fills: [],
  cornerRadius: 0,
  flow: {
    participation: 'flow',
    sizing: { horizontal: 'fixed', vertical: 'fixed' },
  },
});
function row(
  children: WebImportLayerNode[],
  reverse = false,
): WebImportLayerTree {
  return {
    assets: [],
    root: {
      kind: 'frame',
      name: 'row',
      rect: { x: 0, y: 0, width: 200, height: 40 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      flow: {
        participation: 'flow',
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      },
      layout: {
        display: 'flex',
        direction: 'horizontal',
        wrap: false,
        reverse,
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: 'packed',
        gap: reverse ? 0 : 10,
        counterGap: 0,
        padding: [0, 0, 0, 0],
      },
      children,
    },
  };
}
async function solved(tree: WebImportLayerTree) {
  const result = await convertWebLayers(tree);
  const root = result.nodes[0]!;
  const children = result.nodes.filter((child) => child.parentId === root.id);
  const state = createAuthoredFlexState(root, children, {
    surface: 'test',
    revision: 'responsive',
  })!;
  const resolved = resolveFlexLayout(canonicalizeFlexState(state).state);
  expect(resolved.diagnostics).toEqual([]);
  for (const child of children)
    expect(resolved.items.get(child.id) ?? child.components.transform).toEqual(
      child.components.transform,
    );
  return result;
}
it('preserves flex margins through measured responsive inference and reports unsupported CSS policy', async () => {
  const result = await solved(
    row([child('first', 20, 50), child('second', 80, 50)]),
  );
  expect(result.warnings).toEqual([
    expect.objectContaining({
      nodeId: result.rootIds[0],
      reason: expect.stringContaining('preserved the measured geometry'),
    }),
  ]);
});
it('preserves row-reverse main-axis justification and original painter order', async () => {
  const result = await solved(
    row([child('first', 160, 40), child('second', 120, 40)], true),
  );
  expect(result.warnings).toEqual([]);
  expect(result.nodes.slice(1).map((node) => node.name)).toEqual([
    'second',
    'first',
  ]);
  expect(result.nodes[0]!.components.children!.flexLayout).toMatchObject({
    alignment: { horizontal: 'end' },
    stacking: 'first-on-top',
  });
});
it('coalesces rendered lines while preserving paragraph indent, alignment and full logical text', async () => {
  const tree: WebImportLayerTree = {
    assets: [],
    root: {
      kind: 'frame',
      name: 'paragraph',
      rect: { x: 0, y: 0, width: 200, height: 48 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      flow: {
        participation: 'flow',
        sizing: { horizontal: 'fill', vertical: 'hug' },
      },
      layout: {
        display: 'block',
        direction: 'vertical',
        wrap: false,
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: 'packed',
        gap: 0,
        counterGap: 0,
        padding: [0, 0, 0, 0],
      },
      textFlow: {
        characters:
          'Indented text continues as one complete editable paragraph.',
        wrap: true,
        textAlign: 'left',
        paragraphIndent: 30,
      },
      children: [0, 1].map((index) => ({
        kind: 'text',
        name: 'line',
        rect: {
          x: index === 0 ? 30 : 0,
          y: 2 + index * 24,
          width: 160,
          height: 20,
        },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        text: {
          characters: 'fragment',
          measured: true,
          fontFamily: 'Inter',
          fontSize: 20,
          color: { r: 0, g: 0, b: 0, a: 1 },
          lineHeight: { unit: 'px', value: 24 },
        },
      })),
    },
  };
  const result = await convertWebLayers(tree);
  expect(result.nodes).toHaveLength(2);
  const text = result.nodes[1]!;
  expect(text.components.transform).toMatchObject({
    x: 0,
    y: 0,
    width: 200,
    height: 48,
  });
  expect(text.components.text!.autoResize).toBe('auto-height');
  expect(textFragmentToPmJson(text.components.text!.doc)).toMatchObject({
    content: [
      {
        attrs: { paragraphIndent: 30 },
        content: [{ text: tree.root.textFlow!.characters }],
      },
    ],
  });
});

it('keeps an explicit CSS block height fixed when wrapping text grows', async () => {
  const tree = row([child('paragraph', 0, 200)]);
  if (tree.root.kind !== 'frame') throw new Error('Expected frame fixture');
  tree.root.layout!.display = 'block';
  tree.root.layout!.direction = 'vertical';
  tree.root.rect.height = 100;
  tree.root.children[0]!.rect.height = 24;
  tree.root.children[0]!.flow!.sizing.vertical = 'hug';
  const result = await convertWebLayers(tree);
  const root = result.nodes[0]!;
  const paragraph = result.nodes[1]!;
  expect(root.components.children!.flexLayout!.sizing.vertical).toBe('fixed');
  const state = createAuthoredFlexState(
    root,
    [
      {
        ...paragraph,
        components: {
          ...paragraph.components,
          transform: { ...paragraph.components.transform, height: 48 },
        },
      },
    ],
    { surface: 'test', revision: 'responsive' },
  )!;
  expect(
    resolveFlexLayout(canonicalizeFlexState(state).state).container.height,
  ).toBe(100);
});

it('keeps cleanup-excluded leaves out of source flex flow and preserves neighbours after insertion', async () => {
  const result = await solved(
    row([child('first', 0, 40), child('empty', 50, 0), child('last', 60, 40)]),
  );
  const root = result.nodes[0]!;
  expect(
    result.nodes.find((node) => node.name === 'empty')!.components.layoutChild!
      .participation,
  ).toBe('absolute');
  const children = result.nodes
    .slice(1)
    .filter((node) => node.name !== 'empty');
  const state = createAuthoredFlexState(root, children, {
    surface: 'test',
    revision: 'after-cleanup',
  })!;
  const resolved = resolveFlexLayout(canonicalizeFlexState(state).state);
  expect(
    resolved.items.get(children.find((node) => node.name === 'last')!.id)!.x,
  ).toBe(60);
});

it('never re-enables irregular inline fragments as vertical block flow', async () => {
  const tree = row([
    child('normal', 0, 50),
    child('inline', 55, 40),
    child('next line', 0, 90),
  ]);
  if (tree.root.kind !== 'frame') throw new Error('frame fixture');
  tree.root.rect.height = 48;
  tree.root.layout!.display = 'block';
  tree.root.layout!.direction = 'vertical';
  tree.root.children[0]!.rect.height = 20;
  tree.root.children[1]!.rect.height = 20;
  tree.root.children[2]!.rect = { x: 0, y: 24, width: 90, height: 20 };
  const result = await solved(tree);
  expect(
    result.nodes[0]!.components.children!.flexLayout!.sizing.vertical,
  ).toBe('fixed');
});

it('normalizes a measured anonymous label to its line box before inferring parent padding', async () => {
  const tree = row([]);
  if (tree.root.kind !== 'frame') throw new Error('frame fixture');
  tree.root.rect = { x: 0, y: 0, width: 148.546875, height: 44 };
  tree.root.layout!.alignment = { horizontal: 'center', vertical: 'center' };
  tree.root.layout!.padding = [10, 22, 10, 22];
  tree.root.layout!.gap = 0;
  tree.root.children = [
    {
      kind: 'text',
      name: 'label',
      rect: { x: 22, y: 13.5, width: 104.546875, height: 17 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      text: {
        measured: true,
        characters: 'Join the waitlist',
        fontFamily: 'Inter',
        fontSize: 14,
        fontWeight: 500,
        lineHeight: { unit: 'px', value: 19.6 },
        color: { r: 0, g: 0, b: 0, a: 1 },
      },
    },
  ];
  const result = await convertWebLayers(tree);
  const text = result.nodes[1]!;
  expect(text.components.transform.y).toBeCloseTo(12.2);
  expect(text.components.transform.height).toBe(19.6);
  expect(result.nodes[0]!.components.children!.flexLayout!.padding).toEqual({
    top: 10,
    right: 22,
    bottom: 10,
    left: 22,
  });
});
