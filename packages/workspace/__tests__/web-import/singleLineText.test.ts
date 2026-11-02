/**
 * A text the browser laid out on ONE line must not be able to wrap in Crystal.
 *
 * The capture carries the paragraph's line fragments, so the browser's line
 * count is known. A shrink-to-fit column (an inline-block label, a token chip)
 * is exactly as wide as its one line, to the 1/64 px layout quantum. Crystal's
 * own layout can come out a hair wider than that column: render-core applies
 * letter spacing between letters only while the CSS box also carries it after
 * the last one, shaping differs by hundredths of a pixel, and a substituted
 * font is wider outright. Filling that column made every such label wrap
 * ("Overvie / w"). Its width is the content's, so it is imported as
 * content-sized text — centred or not, when the column itself is
 * shrink-to-fit. A centred or end-aligned line in a column something else
 * sizes, a column the line does NOT reach, and every multi-line paragraph keep
 * their fill width and wrap exactly as before.
 */
import { expect, it } from 'vitest';
import type {
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import type { BaseNode } from '@repo/engine/nodes';
import { coalesceCapturedText } from '../../src/web-import/coalesceCapturedText';
import { convertWebLayers } from '../../src/web-import/convertWebLayers';

type Frame = Extract<WebImportLayerNode, { kind: 'frame' }>;

const LINE = 25.830009;

function leaf(
  characters: string,
  rect: { x: number; y: number; width: number; height: number },
): WebImportLayerNode {
  return {
    kind: 'text',
    name: 'run',
    rect,
    opacity: 1,
    fills: [],
    cornerRadius: 0,
    text: {
      measured: true,
      characters,
      fontFamily: 'Inter',
      fontSize: 25.830009,
      fontWeight: 500,
      lineHeight: { unit: 'px', value: LINE },
      letterSpacing: { unit: 'px', value: -0.904 },
      color: { r: 0.19, g: 0.19, b: 0.19, a: 1 },
    },
  };
}

/** A block paragraph (`<span style="display:block">`) of the given column. */
function paragraph(
  name: string,
  characters: string,
  column: number,
  leaves: WebImportLayerNode[],
  textAlign: 'left' | 'center' = 'left',
): Frame {
  const height = Math.max(
    ...leaves.map((child) => child.rect.y + child.rect.height),
  );
  return {
    kind: 'frame',
    name,
    rect: { x: 0, y: 0, width: column, height },
    opacity: 1,
    fills: [],
    cornerRadius: 0,
    flow: {
      participation: 'flow',
      sizing: { horizontal: 'hug', vertical: 'hug' },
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
    textFlow: { characters, wrap: true, textAlign },
    children: leaves,
  };
}

const overview = () =>
  paragraph('tab', 'Overview', 103.6189944375, [
    leaf('Overview', { x: 0, y: 0, width: 103.6189944375, height: LINE }),
  ]);
const centered = () =>
  paragraph(
    'heading',
    'Your next idea starts here.',
    616.484375,
    [
      leaf('Your next idea starts here.', {
        x: 0,
        y: 0,
        width: 616.484375,
        height: LINE,
      }),
    ],
    'center',
  );
/** One line in a column it does not reach: the column, not the text, sets the width. */
const constrained = () =>
  paragraph('cell', 'color.ink', 132.390625, [
    leaf('color.ink', { x: 0, y: 0, width: 42.578125, height: LINE }),
  ]);
/** Two lines: the column wraps it, and must keep doing so. */
const wrapped = () =>
  paragraph('copy', 'Put AI agents to work on your canvas.', 360, [
    leaf('Put AI agents to work ', { x: 0, y: 0, width: 300, height: LINE }),
    leaf('on your canvas.', { x: 0, y: LINE, width: 200, height: LINE }),
  ]);
/** WebKit can hand one fragment that spans both lines of a paragraph. */
const spanningFragment = () =>
  paragraph('h2', 'Your next move, one Tab away.', 420, [
    leaf('Your next move, o', { x: 0, y: 0, width: 374, height: 2 * LINE }),
    leaf('ne Tab away.', { x: 0, y: LINE, width: 300, height: LINE }),
  ]);

function tree(children: WebImportLayerNode[]): WebImportLayerTree {
  return {
    assets: [],
    root: {
      kind: 'frame',
      name: 'nav',
      rect: { x: 0, y: 0, width: 1440, height: 400 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      layout: {
        display: 'flex',
        direction: 'vertical',
        wrap: false,
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: 'packed',
        gap: 0,
        counterGap: 0,
        padding: [0, 0, 0, 0],
      },
      children: children.map((child, index) => ({
        ...child,
        rect: { ...child.rect, y: index * 60 },
      })),
    },
  };
}

function textOf(nodes: readonly BaseNode[], parentName: string): BaseNode {
  const parent = nodes.find((node) => node.name === parentName)!;
  return nodes.find((node) => node.parentId === parent.id && node.components.text)!;
}

it('imports a content-sized one-line paragraph as content-sized text', () => {
  const [text] = coalesceCapturedText(overview());
  expect(text!.flow?.sizing.horizontal).toBe('hug');
});

it('imports a centred one-line label in a shrink-to-fit column as content-sized text', () => {
  // The column is as wide as its line, so centring inside it places nothing;
  // filling it froze the browser's width and wrapped the label ("Canva / s")
  // whenever Crystal's face came out wider.
  const [text] = coalesceCapturedText(centered());
  expect(text!.flow?.sizing.horizontal).toBe('hug');
});

it('keeps a centred one-line paragraph placed by a column something else sizes', () => {
  // Crystal's line can come out narrower than the browser's (WebKit's
  // synthesized bold): a content-sized box would then sit off centre.
  const source = centered();
  const [text] = coalesceCapturedText({
    ...source,
    flow: { ...source.flow!, sizing: { horizontal: 'fill', vertical: 'hug' } },
  });
  expect(text!.flow?.sizing.horizontal).toBe('fill');
});

it('keeps fill width for a one-line paragraph that does not reach its column', () => {
  const [text] = coalesceCapturedText(constrained());
  expect(text!.flow?.sizing.horizontal).toBe('fill');
});

it('keeps fill width for every multi-line paragraph, including a fragment spanning two lines', () => {
  for (const source of [wrapped(), spanningFragment()]) {
    const [text] = coalesceCapturedText(source);
    expect(text!.flow?.sizing.horizontal).toBe('fill');
  }
});

it('gives a one-line label a non-wrapping text mode through the whole conversion', async () => {
  const { nodes } = await convertWebLayers(
    tree([overview(), centered(), constrained(), wrapped(), spanningFragment()]),
  );
  for (const name of ['tab', 'heading']) {
    const text = textOf(nodes, name);
    // `auto-width` lays out unbounded: whatever width Crystal's shaping
    // arrives at, the browser's one line stays one line.
    expect(text.components.text!.autoResize).toBe('auto-width');
    expect(text.components.layoutChild?.sizing.horizontal).not.toBe('fill');
  }
  for (const name of ['cell', 'copy', 'h2']) {
    const text = textOf(nodes, name);
    expect(text.components.text!.autoResize).toBe('auto-height');
    expect(text.components.layoutChild?.sizing.horizontal).toBe('fill');
  }
});

/** A link whose label is an anonymous flex item, centred in a 44 px tap target. */
const link = (): Frame => ({
  kind: 'frame',
  name: 'a',
  rect: { x: 0, y: 0, width: 35.359375, height: 44 },
  opacity: 1,
  fills: [],
  cornerRadius: 0,
  flow: {
    participation: 'flow',
    sizing: { horizontal: 'hug', vertical: 'hug' },
    minHeight: 44,
  },
  layout: {
    display: 'flex',
    direction: 'horizontal',
    wrap: false,
    alignment: { horizontal: 'start', vertical: 'center' },
    distribution: 'packed',
    gap: 0,
    counterGap: 0,
    padding: [0, 0, 0, 0],
  },
  textFlow: { characters: 'Terms', wrap: true, textAlign: 'left' },
  children: [
    {
      kind: 'text',
      name: 'run',
      rect: { x: 0, y: 14, width: 35.359375, height: 15 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      text: {
        measured: true,
        characters: 'Terms',
        fontFamily: 'Inter',
        fontSize: 13,
        lineHeight: { unit: 'px', value: 18 },
        color: { r: 0, g: 0, b: 0, a: 1 },
      },
    },
  ],
});

it('keeps a content-sized label from wrapping when its container falls back to measured layout', async () => {
  // The measured-geometry fallback cannot tell a column sized BY its text from
  // one that constrains it, and proposed Fill + wrapping for a text spanning
  // its container exactly. The capture can tell, and its answer must survive.
  const { nodes, warnings } = await convertWebLayers(tree([link()]));
  expect(warnings).toContainEqual(
    expect.objectContaining({
      reason: expect.stringContaining('preserved the measured geometry'),
    }),
  );
  const text = textOf(nodes, 'a');
  expect(text.components.text!.autoResize).toBe('auto-width');
  expect(text.components.layoutChild?.sizing.horizontal).not.toBe('fill');
});

/** An inline label: a shrink-to-fit span holding one measured text fragment. */
const inlineLabel = (): Frame => ({
  kind: 'frame',
  name: 'label',
  rect: { x: 0, y: 0, width: 37.265625, height: 15 },
  opacity: 1,
  fills: [],
  cornerRadius: 0,
  flow: {
    participation: 'flow',
    sizing: { horizontal: 'hug', vertical: 'hug' },
  },
  children: [
    {
      kind: 'text',
      name: 'Page 1',
      rect: { x: 0, y: 0, width: 37.265625, height: 15 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      text: {
        measured: true,
        characters: 'Page 1',
        fontFamily: 'Inter',
        fontSize: 12,
        lineHeight: { unit: 'px', value: 15 },
        color: { r: 0, g: 0, b: 0, a: 1 },
      },
    },
  ],
});

it('keeps a measured label content-sized inside the span the source sizes by it', async () => {
  // Filling the span made its width the browser's, and a wider face wrapped
  // the label inside it ("Page / 1").
  const { nodes } = await convertWebLayers(tree([inlineLabel()]));
  const text = textOf(nodes, 'label');
  expect(text.components.text!.autoResize).toBe('auto-width');
  expect(text.components.layoutChild?.sizing.horizontal).not.toBe('fill');
});
