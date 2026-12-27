import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  applyPatch,
  baseNodeFromCrystalNode,
  deriveAssetSize,
  diff,
  fromWorkspace,
  parse,
  print,
  SvgAssetError,
  svgAssetNodes,
  withNode,
  type CrystalNode,
} from '../../src';

/**
 * A Crystal mark: a viewBox with a negative origin and no width/height. A copy kept with
 * the tests, so a new logo on the site never changes the geometry they measure.
 */
const LOGO = readFileSync(
  fileURLToPath(new URL('./fixtures/crystal-mark.svg', import.meta.url)),
  'utf8',
);

const ids = (prefix: string) => (index: number) => `${prefix}-${index}`;

function box(node: CrystalNode) {
  const transform = baseNodeFromCrystalNode(node).node.components.transform;
  return {
    x: transform.x,
    y: transform.y,
    w: transform.width,
    h: transform.height,
  };
}

let workspace: WorkspaceDoc | undefined;
afterEach(async () => {
  await workspace?.destroy();
  workspace = undefined;
});

describe('deriveAssetSize', () => {
  it.each([
    [{ width: 1600, height: 1000 }, {}, { width: 1600, height: 1000 }],
    [
      { width: 1600, height: 1000 },
      { width: 800 },
      { width: 800, height: 500 },
    ],
    [
      { width: 1600, height: 1000 },
      { height: 250 },
      { width: 400, height: 250 },
    ],
    [
      { width: 1600, height: 1000 },
      { width: 300, height: 300 },
      { width: 300, height: 300 },
    ],
    [
      { width: 568, height: 568 },
      { width: 0, height: 120 },
      { width: 120, height: 120 },
    ],
    [{ width: 3, height: 1 }, { width: 100 }, { width: 100, height: 33 }],
  ])('natural %o asked %o lands at %o', (natural, requested, expected) => {
    expect(deriveAssetSize(natural, requested)).toEqual(expected);
  });
});

describe('svgAssetNodes', () => {
  it('maps a negative viewBox origin onto the frame and keeps the paths and their fills', async () => {
    const asset = await svgAssetNodes(LOGO, {
      pageId: 'p',
      parentId: null,
      idFor: ids('logo'),
      name: 'icon.svg',
    });
    expect(asset.viewBox).toEqual({ x: -90, y: -90, width: 568, height: 568 });
    expect(asset.intrinsicSize).toEqual({ width: 568, height: 568 });
    expect(asset.size).toEqual({ width: 568, height: 568 });
    expect(asset.colors).toEqual(['#0a0a0a']);
    const [root, ...layers] = asset.nodes;
    expect(root).toMatchObject({ id: 'logo-0', parentId: null, type: 'frame' });
    expect(root!.attrs.name).toBe('icon.svg');
    expect(layers).toHaveLength(2);
    for (const layer of layers) {
      expect(layer.type).toBe('path');
      expect(layer.parentId).toBe('logo-0');
      const components = baseNodeFromCrystalNode(layer).node.components;
      expect(components.path?.subPaths.length).toBeGreaterThan(0);
      expect(components.fills?.fills[0]?.paint).toMatchObject({
        type: 'solid',
      });
    }
    // The large blob spans x ≈ -0.69..261.1 and y ≈ -3.52..385.7 in viewBox
    // space, so it sits 90 units in from the frame's top-left corner.
    const blob = box(layers[0]!);
    expect(Math.abs(blob.x - 89.3)).toBeLessThan(1);
    expect(Math.abs(blob.y - 86.5)).toBeLessThan(1);
    expect(Math.abs(blob.w - 261.8)).toBeLessThan(1);
  });

  it('derives the missing side from the SVG and scales the geometry with it', async () => {
    const asset = await svgAssetNodes(LOGO, {
      pageId: 'p',
      parentId: 'card',
      idFor: ids('mark'),
      size: { width: 120 },
    });
    expect(asset.size).toEqual({ width: 120, height: 120 });
    expect(box(asset.nodes[0]!)).toMatchObject({ w: 120, h: 120 });
    const scale = 120 / 568;
    const blob = box(asset.nodes[1]!);
    expect(Math.abs(blob.x - 89.3 * scale)).toBeLessThan(1);
    expect(Math.abs(blob.w - 261.8 * scale)).toBeLessThan(1);
  });

  it('keeps the viewBox margin by default and reports where the artwork sits', async () => {
    const asset = await svgAssetNodes(LOGO, {
      pageId: 'p',
      parentId: null,
      idFor: ids('logo'),
    });
    expect(asset.trimmed).toBe(false);
    expect(asset.size).toEqual({ width: 568, height: 568 });
    const content = asset.contentBounds!;
    expect(Math.abs(content.x - 89.3)).toBeLessThan(1);
    expect(568 - (content.x + content.width)).toBeGreaterThan(80);
  });

  it('trims to the drawn artwork, the asked width scaling it with its own aspect', async () => {
    const natural = await svgAssetNodes(LOGO, {
      pageId: 'p',
      parentId: null,
      idFor: ids('logo'),
    });
    const content = natural.contentBounds!;
    const asset = await svgAssetNodes(LOGO, {
      pageId: 'p',
      parentId: null,
      idFor: ids('mark'),
      trim: true,
      size: { width: 30 },
    });
    expect(asset.trimmed).toBe(true);
    expect(asset.size).toEqual({
      width: 30,
      height: Math.round((30 * content.height) / content.width),
    });
    const [, ...layers] = asset.nodes.map(box);
    const left = Math.min(...layers.map((layer) => layer.x));
    const top = Math.min(...layers.map((layer) => layer.y));
    const right = Math.max(...layers.map((layer) => layer.x + layer.w));
    expect(left).toBeCloseTo(0, 0);
    expect(top).toBeCloseTo(0, 0);
    expect(right).toBeCloseTo(30, 0);
  });

  it('keeps groups, strokes and gradients and reports each colour once', async () => {
    const asset = await svgAssetNodes(
      `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="-10 -20 100 50">
        <defs><linearGradient id="g"><stop offset="0" stop-color="#112233"/><stop offset="1" stop-color="#445566"/></linearGradient></defs>
        <g id="badge">
          <rect x="-10" y="-20" width="50" height="25" fill="#ff0000"/>
          <circle cx="60" cy="0" r="5" fill="none" stroke="#00ff00" stroke-width="2"/>
        </g>
        <rect x="40" y="5" width="40" height="20" fill="url(#g)"/>
        <rect x="0" y="0" width="1" height="1" fill="#ff0000"/>
      </svg>`,
      { pageId: 'p', parentId: null, idFor: ids('s') },
    );
    expect(asset.colors).toEqual(['#ff0000', '#00ff00', '#112233', '#445566']);
    const group = asset.nodes.find((node) => node.type === 'group');
    expect(group).toBeDefined();
    const inGroup = asset.nodes.filter((node) => node.parentId === group!.id);
    expect(inGroup).toHaveLength(2);
    // The red rectangle sits at the viewBox origin, scaled ×2.
    const red = inGroup[0]!;
    const groupBox = box(group!);
    const redBox = box(red);
    expect(groupBox.x + redBox.x).toBeCloseTo(0, 3);
    expect(groupBox.y + redBox.y).toBeCloseTo(0, 3);
    expect(redBox.w).toBeCloseTo(100, 3);
    expect(redBox.h).toBeCloseTo(50, 3);
    const strokes = baseNodeFromCrystalNode(inGroup[1]!).node.components
      .strokes;
    expect(strokes?.strokes[0]?.paint).toMatchObject({ type: 'solid' });
  });

  it('is valid .crystal: it prints, parses back unchanged and lands in a workspace', async () => {
    const asset = await svgAssetNodes(LOGO, {
      pageId: 'page',
      parentId: null,
      idFor: ids('logo'),
      size: { height: 64 },
    });
    workspace = await WorkspaceTesting.open({ workspaceId: 'svg-asset' });
    const before = fromWorkspace(workspace);
    const pageId = before.pages[0]!.id;
    let after = before;
    for (const node of asset.nodes)
      after = withNode(after, { ...node, pageId });
    const reparsed = parse(print(after), { mode: 'strict' });
    expect(reparsed.diagnostics).toEqual([]);
    expect(reparsed.doc.nodes.get('logo-1')).toEqual(after.nodes.get('logo-1'));
    const applied = await applyPatch(workspace, diff(before, after), {
      label: 'Place SVG',
      authority: { kind: 'agent' },
    });
    expect(applied.rejected).toEqual([]);
    expect(
      fromWorkspace(workspace).nodes.get('logo-2')?.attrs.subPaths,
    ).toEqual(after.nodes.get('logo-2')?.attrs.subPaths);
  });

  it.each([
    ['<svg', 'invalid-svg'],
    ['<html></html>', 'invalid-svg'],
    [
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>',
      'empty-svg',
    ],
  ])('refuses %s as %s', async (svg, code) => {
    await expect(
      svgAssetNodes(svg, { pageId: 'p', parentId: null, idFor: ids('x') }),
    ).rejects.toMatchObject({ code });
  });

  it('refuses an SVG with more layers than allowed', async () => {
    const error = await svgAssetNodes(LOGO, {
      pageId: 'p',
      parentId: null,
      idFor: ids('x'),
      maxLayers: 2,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SvgAssetError);
    expect(error).toMatchObject({
      code: 'too-large',
      message: 'the SVG has more than 2 layers',
    });
  });

  it('refuses a small SVG whose nested <use>s would draw a billion layers, before drawing them', async () => {
    const levels = Array.from(
      { length: 9 },
      (_, i) => `<g id="l${i + 1}">${`<use href="#l${i}"/>`.repeat(10)}</g>`,
    ).join('');
    await expect(
      svgAssetNodes(
        `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><defs><rect id="l0" width="1" height="1"/>${levels}</defs><use href="#l9"/></svg>`,
        { pageId: 'p', parentId: null, idFor: ids('x'), maxLayers: 4095 },
      ),
    ).rejects.toMatchObject({
      code: 'too-large',
      message: 'the SVG has more than 4095 layers',
    });
  });

  it('takes an SVG at exactly the limit', async () => {
    const free = await svgAssetNodes(LOGO, {
      pageId: 'p',
      parentId: null,
      idFor: ids('x'),
    });
    const limited = await svgAssetNodes(LOGO, {
      pageId: 'p',
      parentId: null,
      idFor: ids('x'),
      maxLayers: free.nodes.length,
    });
    expect(limited).toEqual(free);
    await expect(
      svgAssetNodes(LOGO, {
        pageId: 'p',
        parentId: null,
        idFor: ids('x'),
        maxLayers: free.nodes.length - 1,
      }),
    ).rejects.toMatchObject({ code: 'too-large' });
  });
});
