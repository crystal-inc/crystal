import { describe, expect, it } from 'vitest';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout/defaults';
import { IDENTITY_AFFINE } from '../../src/geometry/affine';
import {
  createResponsiveGeometry,
  resolveResponsiveLayoutPass,
} from '../../src/html-export/responsiveLayout';
import type {
  ResponsiveDocument,
  ResponsiveNode,
} from '../../src/html-export/responsiveModel';

function node(
  key: string,
  width: number,
  height: number,
  extra: Partial<ResponsiveNode> = {},
): ResponsiveNode {
  return {
    key,
    source: { x: 0, y: 0, width, height, rotation: 0 },
    affine: IDENTITY_AFFINE,
    children: [],
    constraints: { horizontal: 'min', vertical: 'min' },
    constrainsChildren: true,
    ...extra,
  };
}
function flex(direction: 'horizontal' | 'vertical', extra = {}) {
  return {
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    sizing: { horizontal: 'fixed' as const, vertical: 'hug' as const },
    padding: { top: 10, right: 10, bottom: 10, left: 10 },
    ...extra,
  };
}
function fill(extra = {}) {
  return {
    sizing: { horizontal: 'fill' as const, vertical: 'hug' as const },
    participation: 'flow' as const,
    ...extra,
  };
}
function solve(model: ResponsiveDocument, width: number) {
  const geometry = createResponsiveGeometry(model);
  for (let pass = 0; pass < 8; pass++)
    if (!resolveResponsiveLayoutPass(model, geometry, width)) break;
  return geometry;
}

describe('responsive HTML layout solver seam', () => {
  it('propagates viewport width through nested Fill columns and Hug height', () => {
    const model: ResponsiveDocument = {
      roots: ['root'],
      width: 600,
      height: 100,
      nodes: [
        node('root', 600, 100, {
          flex: flex('vertical'),
          children: ['column'],
        }),
        node('column', 580, 80, {
          flex: flex('vertical'),
          item: fill(),
          children: ['body', 'footer'],
        }),
        node('body', 560, 40, { item: fill() }),
        node('footer', 560, 20, { item: fill() }),
      ],
    };
    const geometry = solve(model, 320);
    expect(geometry.get('root')).toMatchObject({ width: 320, height: 110 });
    expect(geometry.get('column')).toMatchObject({
      x: 10,
      y: 10,
      width: 300,
      height: 90,
    });
    expect(geometry.get('body')).toMatchObject({
      x: 10,
      y: 10,
      width: 280,
      height: 40,
    });
    expect(geometry.get('footer')).toMatchObject({
      x: 10,
      y: 60,
      width: 280,
      height: 20,
    });
    expect(solve(model, 900).get('body')?.width).toBe(860);
  });

  it('recomputes wrapped card membership from authored basis after Fill allocation', () => {
    const model: ResponsiveDocument = {
      roots: ['root'],
      width: 650,
      height: 100,
      nodes: [
        node('root', 650, 100, {
          flex: flex('horizontal', { wrap: true }),
          children: ['a', 'b', 'c'],
        }),
        ...['a', 'b', 'c'].map((key) =>
          node(key, 200, 50, { item: fill({ wrapBasis: 200 }) }),
        ),
      ],
    };
    const geometry = solve(model, 450);
    expect(geometry.get('a')).toMatchObject({ x: 10, y: 10, width: 210 });
    expect(geometry.get('b')).toMatchObject({ x: 230, y: 10, width: 210 });
    expect(geometry.get('c')).toMatchObject({ x: 10, y: 70, width: 430 });
    expect(geometry.get('root')?.height).toBe(130);
    expect(solve(model, 650).get('c')).toMatchObject({
      y: 10,
      width: 203.33333333333334,
    });
    expect(solve(model, 250).get('root')?.height).toBe(190);
  });

  it('applies constraints to overlays and descendants of resized fixed boxes', () => {
    const model: ResponsiveDocument = {
      roots: ['root'],
      width: 600,
      height: 300,
      nodes: [
        node('root', 600, 300, { children: ['box', 'overlay'] }),
        node('box', 500, 200, {
          source: { x: 20, y: 20, width: 500, height: 200 },
          constraints: { horizontal: 'stretch', vertical: 'min' },
          children: ['caption'],
        }),
        node('caption', 400, 40, {
          source: { x: 10, y: 10, width: 400, height: 40 },
          constraints: { horizontal: 'stretch', vertical: 'min' },
        }),
        node('overlay', 30, 30, {
          source: { x: 550, y: 10, width: 30, height: 30 },
          constraints: { horizontal: 'max', vertical: 'min' },
        }),
      ],
    };
    const geometry = solve(model, 320);
    expect(geometry.get('box')).toMatchObject({ x: 20, width: 220 });
    expect(geometry.get('caption')).toMatchObject({ x: 10, width: 120 });
    expect(geometry.get('overlay')).toMatchObject({ x: 270, width: 30 });
  });

  it('uses current text width and ceils intrinsic extents before Hug propagation', () => {
    const model: ResponsiveDocument = {
      roots: ['root'],
      width: 600,
      height: 100,
      nodes: [
        node('root', 600, 100, { flex: flex('vertical'), children: ['text'] }),
        node('text', 580, 20, {
          item: fill(),
          text: { autoResize: 'auto-height' },
        }),
      ],
    };
    const geometry = createResponsiveGeometry(model);
    for (let pass = 0; pass < 5; pass++)
      resolveResponsiveLayoutPass(model, geometry, 320, (_node, current) => ({
        width: 900.2,
        height: current.width < 400 ? 60.2 : 20.2,
        firstLineHeight: 20.2,
      }));
    expect(geometry.get('text')).toMatchObject({ width: 300, height: 61 });
    expect(geometry.get('root')?.height).toBe(81);
  });
});

it('retains equal grid tracks on the partial final row after viewport allocation', () => {
  const model: ResponsiveDocument = {
    roots: ['root'],
    width: 650,
    height: 100,
    nodes: [
      node('root', 650, 100, {
        flex: flex('horizontal', { wrap: true, wrapTrackSizing: 'equal' }),
        children: ['a', 'b', 'c'],
      }),
      ...['a', 'b', 'c'].map((key) =>
        node(key, 200, 50, { item: fill({ wrapBasis: 200 }) }),
      ),
    ],
  };
  const geometry = solve(model, 450);
  expect(geometry.get('a')).toMatchObject({ x: 10, y: 10, width: 210 });
  expect(geometry.get('b')).toMatchObject({ x: 230, y: 10, width: 210 });
  expect(geometry.get('c')).toMatchObject({ x: 10, y: 70, width: 210 });
});

it('keeps equal track membership independent of capped card width in browser layout', () => {
  const model: ResponsiveDocument = {
    roots: ['root'],
    width: 650,
    height: 100,
    nodes: [
      node('root', 650, 100, {
        flex: flex('horizontal', { wrap: true, wrapTrackSizing: 'equal' }),
        children: ['a', 'b', 'c'],
      }),
      ...['a', 'b', 'c'].map((key) =>
        node(key, 200, 50, {
          item: fill({
            wrapBasis: 200,
            bounds: { horizontal: { max: 100 }, vertical: {} },
          }),
        }),
      ),
    ],
  };
  const geometry = solve(model, 450);
  expect(geometry.get('b')).toMatchObject({ x: 230, y: 10, width: 100 });
  expect(geometry.get('c')).toMatchObject({ x: 10, y: 70, width: 100 });
});
