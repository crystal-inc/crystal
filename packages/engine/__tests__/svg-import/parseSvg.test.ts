import { describe, it, expect } from 'vitest';
import { parseSvg } from '../../src/svg-import';
import { resolveNodeConstraints } from '../../src/layout/frameConstraints';
import type { BaseNode } from '../../src/nodes/types';

describe('parseSvg: declared size', () => {
  it('reports the intrinsic size and the viewBox, negative origins included', async () => {
    const result = await parseSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-90 -90 568 568"></svg>`,
    );
    expect(result.intrinsicSize).toEqual({ width: 568, height: 568 });
    expect(result.viewBox).toEqual({ x: -90, y: -90, width: 568, height: 568 });
  });

  it('keeps the declared size when the caller overrides the frame size', async () => {
    const result = await parseSvg(
      `<svg width="40" height="20" xmlns="http://www.w3.org/2000/svg"></svg>`,
      { size: { width: 80, height: 40 } },
    );
    expect(result.intrinsicSize).toEqual({ width: 40, height: 20 });
    expect(result.viewBox).toBeNull();
    expect(result.tree.components.transform.width).toBe(80);
  });
});

describe('parseSvg', () => {
  it('returns an empty frame for a 100x100 empty SVG', async () => {
    const svg = `<svg width="100" height="100" xmlns="http://www.w3.org/2000/svg"></svg>`;
    const { tree, skipReport } = await parseSvg(svg);

    expect(tree.type).toBe('frame');
    expect(tree.components.transform.width).toBe(100);
    expect(tree.components.transform.height).toBe(100);
    expect(skipReport.skipped).toEqual([]);
  });

  it('prefers width/height over viewBox for the outer frame size', async () => {
    // The user-stated rendered size wins; viewBox defines the inner coordinate
    // system for content (handled separately by computeViewBoxTransform).
    const svg = `<svg width="800px" height="800px" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(800);
    expect(tree.components.transform.height).toBe(800);
  });

  it('falls back to viewBox when width/height are missing', async () => {
    const svg = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(24);
    expect(tree.components.transform.height).toBe(24);
  });

  it('falls back to viewBox when width is a percentage (not meaningful for a static import)', async () => {
    const svg = `<svg width="100%" height="100%" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(24);
    expect(tree.components.transform.height).toBe(24);
  });

  it('scales path geometry from viewBox space into the frame size', async () => {
    // viewBox is 32×32, frame is 800×800: every coord should be 25× larger.
    const svg = `<svg width="800" height="800" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><path d="M 0 0 L 32 32"/></svg>`;
    const { tree } = await parseSvg(svg);
    const path = (
      tree as {
        _children?: {
          components: {
            path: { subPaths: { vertices: { x: number; y: number }[] }[] };
          };
        }[];
      }
    )._children![0]!;
    const verts = path.components.path.subPaths[0]!.vertices;
    expect(verts[0]).toMatchObject({ x: 0, y: 0 });
    expect(verts[1]).toMatchObject({ x: 800, y: 800 });
  });

  it('translates path geometry when viewBox has a non-zero origin', async () => {
    // Material Symbols style: viewBox starts at y=-960. Path point (0, -960)
    // in viewBox space maps to the top-left of the frame.
    const svg = `<svg width="24" height="24" viewBox="0 -960 960 960"><path d="M 0 -960 L 960 0"/></svg>`;
    const { tree } = await parseSvg(svg);
    const path = (
      tree as {
        _children?: {
          components: {
            path: { subPaths: { vertices: { x: number; y: number }[] }[] };
          };
        }[];
      }
    )._children![0]!;
    const verts = path.components.path.subPaths[0]!.vertices;
    expect(verts[0]).toMatchObject({ x: 0, y: 0 });
    expect(verts[1]).toMatchObject({ x: 24, y: 24 });
  });

  it('falls back to 100x100 default when neither viewBox nor width/height present', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(100);
    expect(tree.components.transform.height).toBe(100);
  });

  it('ignores malformed viewBox and falls back to width/height', async () => {
    const svg = `<svg viewBox="abc" width="50" height="60"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(50);
    expect(tree.components.transform.height).toBe(60);
  });

  it('ignores partial viewBox (wrong number of values) and falls back to width/height', async () => {
    const svg = `<svg viewBox="0 0" width="40" height="40"></svg>`;
    const { tree } = await parseSvg(svg);

    expect(tree.components.transform.width).toBe(40);
    expect(tree.components.transform.height).toBe(40);
  });

  it('throws for non-SVG root element', async () => {
    // svgson validates that the root is <svg> before we get a chance to.
    // It throws "nothing to parse" for any non-svg root.
    await expect(parseSvg('<div/>')).rejects.toThrow();
  });

  it('rejects cleanly (not a raw svgson TypeError) on malformed / truncated markup', async () => {
    // A real capture (linear.app) truncated an SVG mid-tag; svgson's parser then
    // throws a raw "Cannot read properties of undefined (reading 'children')".
    // parseSvg must surface its OWN clean, intentional error at the boundary so
    // callers catch a predictable message instead of a leaked dependency crash.
    const truncated =
      "<svg xmlns='http://www.w3.org/2000/svg' width='1280' height='832'><path d='M0 0h10v10H0z'/><g filter='url(#a";
    await expect(parseSvg(truncated)).rejects.toThrow(
      'Could not parse SVG markup',
    );
  });

  describe('<style> blocks', () => {
    it('applies a class rule to a path', async () => {
      const svg = `
        <svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
          <style>.red { fill: #ff0000; }</style>
          <path class="red" d="M 0 0 L 10 10"/>
        </svg>`;
      const { tree, skipReport } = await parseSvg(svg);
      const path = (
        tree as {
          _children?: {
            components: {
              fills: {
                fills: { paint: { type: string; color: { r: number } } }[];
              };
            };
          }[];
        }
      )._children![0]!;
      const fill = path.components.fills.fills[0]!;
      expect(fill.paint.type).toBe('solid');
      expect(fill.paint.color.r).toBeCloseTo(1, 5);
      expect(skipReport.skipped).toEqual([]);
    });

    it('inline style attribute overrides the stylesheet rule (precedence)', async () => {
      const svg = `
        <svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
          <style>.red { fill: #ff0000; }</style>
          <path class="red" style="fill:#00ff00" d="M 0 0 L 10 10"/>
        </svg>`;
      const { tree } = await parseSvg(svg);
      const path = (
        tree as {
          _children?: {
            components: {
              fills: {
                fills: { paint: { color: { r: number; g: number } } }[];
              };
            };
          }[];
        }
      )._children![0]!;
      expect(path.components.fills.fills[0]!.paint.color.g).toBeCloseTo(1, 5);
      expect(path.components.fills.fills[0]!.paint.color.r).toBeCloseTo(0, 5);
    });

    it('reports complex selectors in the skip report and drops the rule', async () => {
      const svg = `
        <svg width="10" height="10" xmlns="http://www.w3.org/2000/svg">
          <style>.a > .b { fill: red; }</style>
          <path d="M 0 0 L 10 10"/>
        </svg>`;
      const { skipReport } = await parseSvg(svg);
      const entry = skipReport.skipped.find(
        (s) => s.kind === 'css-complex-selector',
      );
      expect(entry).toBeDefined();
      expect(entry?.details).toContain('.a > .b');
    });
  });

  describe('preserveAspectRatio', () => {
    it('letter-boxes content with `xMidYMid meet` (default) when AR mismatches', async () => {
      // viewBox 10×20 in frame 100×100: uniform scale = min(10, 5) = 5,
      // scaled content is 50×100, centred horizontally → 25px slack on each side.
      // Path's transform AABB carries the slack; vertices are local to the AABB.
      const svg = `
        <svg width="100" height="100" viewBox="0 0 10 20" xmlns="http://www.w3.org/2000/svg">
          <path d="M 0 0 L 10 20"/>
        </svg>`;
      const { tree } = await parseSvg(svg);
      const path = (
        tree as {
          _children?: {
            components: {
              transform: {
                x: number;
                y: number;
                width: number;
                height: number;
              };
            };
          }[];
        }
      )._children![0]!;
      expect(path.components.transform.x).toBeCloseTo(25, 5);
      expect(path.components.transform.y).toBeCloseTo(0, 5);
      expect(path.components.transform.width).toBeCloseTo(50, 5);
      expect(path.components.transform.height).toBeCloseTo(100, 5);
    });

    it('stretches independently with `preserveAspectRatio="none"`', async () => {
      const svg = `
        <svg width="100" height="100" viewBox="0 0 10 20" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M 0 0 L 10 20"/>
        </svg>`;
      const { tree } = await parseSvg(svg);
      const path = (
        tree as {
          _children?: {
            components: {
              transform: {
                x: number;
                y: number;
                width: number;
                height: number;
              };
            };
          }[];
        }
      )._children![0]!;
      // No letter-box slack: sx=10, sy=5 → path fills frame.
      expect(path.components.transform.x).toBeCloseTo(0, 5);
      expect(path.components.transform.y).toBeCloseTo(0, 5);
      expect(path.components.transform.width).toBeCloseTo(100, 5);
      expect(path.components.transform.height).toBeCloseTo(100, 5);
    });

    it('aligns to xMin yMax with `xMinYMax meet`', async () => {
      // Same setup as the meet test, but anchored left + bottom: no x slack, no y slack
      // (y was already at max content size).
      const svg = `
        <svg width="100" height="100" viewBox="0 0 10 20" preserveAspectRatio="xMinYMax meet" xmlns="http://www.w3.org/2000/svg">
          <path d="M 0 0 L 10 20"/>
        </svg>`;
      const { tree } = await parseSvg(svg);
      const path = (
        tree as {
          _children?: {
            components: {
              transform: {
                x: number;
                y: number;
                width: number;
                height: number;
              };
            };
          }[];
        }
      )._children![0]!;
      expect(path.components.transform.x).toBeCloseTo(0, 5);
      expect(path.components.transform.y).toBeCloseTo(0, 5);
      expect(path.components.transform.width).toBeCloseTo(50, 5);
      expect(path.components.transform.height).toBeCloseTo(100, 5);
    });

    it('xMaxYMax meet anchors content to the bottom-right when there is x slack', async () => {
      // Need x slack: viewBox 5×10 in 100×100, scale = min(20, 10) = 10,
      // content = 50×100, x slack = 50 → align Max → tx = 50.
      const svg = `
        <svg width="100" height="100" viewBox="0 0 5 10" preserveAspectRatio="xMaxYMax meet" xmlns="http://www.w3.org/2000/svg">
          <path d="M 0 0 L 5 10"/>
        </svg>`;
      const { tree } = await parseSvg(svg);
      const path = (
        tree as {
          _children?: {
            components: { transform: { x: number; width: number } };
          }[];
        }
      )._children![0]!;
      expect(path.components.transform.x).toBeCloseTo(50, 5);
      expect(path.components.transform.width).toBeCloseTo(50, 5);
    });
  });

  describe('size override', () => {
    it('overrides the frame size and scales viewBox content to it', async () => {
      // An importer placing the SVG at a captured 100×100 rect: the declared
      // 20×20 size is ignored and the 0..10 viewBox geometry scales to 0..100.
      const svg = `<svg width="20" height="20" viewBox="0 0 10 10" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg"><path d="M 0 0 L 10 10"/></svg>`;
      const { tree } = await parseSvg(svg, {
        size: { width: 100, height: 100 },
      });

      expect(tree.components.transform.width).toBe(100);
      expect(tree.components.transform.height).toBe(100);
      const path = (
        tree as {
          _children?: {
            components: {
              path: { subPaths: { vertices: { x: number; y: number }[] }[] };
            };
          }[];
        }
      )._children![0]!;
      const verts = path.components.path.subPaths[0]!.vertices;
      expect(verts[0]).toMatchObject({ x: 0, y: 0 });
      expect(verts[1]).toMatchObject({ x: 100, y: 100 });
    });

    it('treats intrinsic size as the viewBox when none is declared, so override still scales content', async () => {
      // No viewBox: without the synthetic-viewBox fallback the path would paint at
      // raw 0..10 coords inside a 50×50 frame; with it, content scales to fill.
      const svg = `<svg width="10" height="10" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg"><path d="M 0 0 L 10 10"/></svg>`;
      const { tree } = await parseSvg(svg, { size: { width: 50, height: 50 } });

      expect(tree.components.transform.width).toBe(50);
      expect(tree.components.transform.height).toBe(50);
      const path = (
        tree as {
          _children?: {
            components: {
              path: { subPaths: { vertices: { x: number; y: number }[] }[] };
            };
          }[];
        }
      )._children![0]!;
      const verts = path.components.path.subPaths[0]!.vertices;
      expect(verts[1]).toMatchObject({ x: 50, y: 50 });
    });

    it('ignores a non-positive override and uses the intrinsic size', async () => {
      const svg = `<svg width="30" height="40" xmlns="http://www.w3.org/2000/svg"></svg>`;
      const { tree } = await parseSvg(svg, { size: { width: 0, height: 0 } });

      expect(tree.components.transform.width).toBe(30);
      expect(tree.components.transform.height).toBe(40);
    });
  });
});

describe('parseSvg: the imported artwork scales with its frame', () => {
  type Parsed = BaseNode & { _children?: Parsed[] };
  async function importLayers() {
    const { tree } = await parseSvg(
      `<svg width="100" height="50" xmlns="http://www.w3.org/2000/svg"><path d="M0 0H10V10Z"/><g><rect width="5" height="5"/><g><circle r="3" cx="20" cy="20"/></g></g></svg>`,
    );
    // The parsed tree links layers by `_children` alone; give each its parent
    // as the document will once it is placed.
    const layers: Parsed[] = [];
    const byId = new Map<string, Parsed>([[tree.id, tree as Parsed]]);
    const visit = (node: Parsed) => {
      for (const child of node._children ?? []) {
        child.parentId = node.id;
        layers.push(child);
        byId.set(child.id, child);
        visit(child);
      }
    };
    visit(tree as Parsed);
    return { tree, layers, getNode: (id: string) => byId.get(id) };
  }

  it('scales every layer the frame holds, groups passing it to their layers', async () => {
    const { tree, layers, getNode } = await importLayers();

    expect(layers.map((node) => node.type)).toEqual([
      'path',
      'group',
      'path',
      'group',
      'path',
    ]);
    // Set on the frame's own layers; a group's layers inherit it.
    expect(layers.map((node) => node.components.constraints)).toEqual([
      { horizontal: 'scale', vertical: 'scale' },
      { horizontal: 'scale', vertical: 'scale' },
      undefined,
      undefined,
      undefined,
    ]);
    for (const node of layers)
      expect(resolveNodeConstraints(node, getNode)).toEqual({
        horizontal: 'scale',
        vertical: 'scale',
      });
    expect(tree.components.constraints).toBeUndefined();
  });

  it("lets a later change to a group's constraints reach the layers in it", async () => {
    const { layers, getNode } = await importLayers();
    const group = layers[1]!;
    group.components.constraints = { horizontal: 'max', vertical: 'center' };

    for (const node of layers.slice(2))
      expect(resolveNodeConstraints(node, getNode)).toEqual({
        horizontal: 'max',
        vertical: 'center',
      });
  });
});

describe('parseSvg: drawn content and cropping to it', () => {
  // A 10×20 rectangle with a 4-wide centred stroke, 30 units inside a padded box.
  const PADDED = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-30 -30 100 100">
    <rect x="0" y="0" width="10" height="20" fill="#000" stroke="#000" stroke-width="4"/>
    <g transform="translate(20 0)"><circle cx="5" cy="5" r="5" fill="#000"/></g>
  </svg>`;
  const layerBox = (layer: BaseNode | undefined) => {
    const { x, y, width, height } = layer!.components.transform;
    return { x, y, width, height };
  };
  const childrenOf = (node: BaseNode) =>
    (node as { _children?: BaseNode[] })._children ?? [];

  it('reports where the layers paint in the frame, strokes included', async () => {
    const { contentBounds } = await parseSvg(PADDED);
    // Stroke reach 2 around the rectangle (28..42 × 28..52); the circle ends at x 60.
    expect(contentBounds!.x).toBeCloseTo(28, 3);
    expect(contentBounds!.y).toBeCloseTo(28, 3);
    expect(contentBounds!.width).toBeCloseTo(32, 3);
    expect(contentBounds!.height).toBeCloseTo(24, 3);
  });

  it('reports no content for an SVG that draws nothing', async () => {
    const { contentBounds } = await parseSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>`,
    );
    expect(contentBounds).toBeNull();
  });

  it('crops to a region of the intrinsic box at its own size, or scaled into the asked size', async () => {
    const crop = (await parseSvg(PADDED)).contentBounds!;
    const own = await parseSvg(PADDED, { crop });
    expect(own.tree.components.transform.width).toBeCloseTo(32, 3);
    expect(own.tree.components.transform.height).toBeCloseTo(24, 3);
    expect(own.contentBounds!.x).toBeCloseTo(0, 3);
    expect(own.contentBounds!.y).toBeCloseTo(0, 3);
    expect(own.contentBounds!.width).toBeCloseTo(32, 3);

    const doubled = await parseSvg(PADDED, {
      crop,
      size: { width: 64, height: 48 },
    });
    const rect = layerBox(childrenOf(doubled.tree)[0]);
    expect(rect.x).toBeCloseTo(4, 3);
    expect(rect.y).toBeCloseTo(4, 3);
    expect(rect.width).toBeCloseTo(20, 3);
    expect(rect.height).toBeCloseTo(40, 3);
  });
});

describe('parseSvg: stroke width follows the drawing scale', () => {
  const strokeWeightsOf = (node: BaseNode): number[] => {
    const own = (node.components.strokes?.strokes ?? []).map((stroke) => {
      const weight = stroke.weight as { kind: string; value: number };
      return weight.value;
    });
    const children = (node as { _children?: BaseNode[] })._children ?? [];
    return [...own, ...children.flatMap(strokeWeightsOf)];
  };

  it.each([
    // A 24-unit icon drawn at 12 px: a 1.5 stroke is 0.75 px wide on the page.
    [
      'viewBox shrunk to the drawn size',
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M2 12h20" stroke="#000" stroke-width="1.5"/></svg>`,
      { width: 12, height: 12 },
      0.75,
    ],
    // Non-square viewBox under the default xMidYMid meet: the smaller scale wins.
    [
      'viewBox met into a box of another aspect',
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-32 -32 452 450"><path d="M0 0L100 100" stroke="#000" stroke-width="32"/></svg>`,
      { width: 18, height: 18 },
      (32 * 18) / 452,
    ],
    // An element transform scales its stroke as well.
    [
      'element transform',
      `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><g transform="scale(2)"><path d="M0 0L10 10" stroke="#000" stroke-width="3"/></g></svg>`,
      undefined,
      6,
    ],
    // `vector-effect: non-scaling-stroke` keeps the authored width.
    [
      'non-scaling stroke',
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M2 12h20" stroke="#000" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`,
      { width: 12, height: 12 },
      1.5,
    ],
  ])('%s', async (_label, svg, size, expected) => {
    const { tree } = await parseSvg(svg, size ? { size } : {});
    const weights = strokeWeightsOf(tree);
    expect(weights).toHaveLength(1);
    expect(weights[0]).toBeCloseTo(expected, 4);
  });
});
