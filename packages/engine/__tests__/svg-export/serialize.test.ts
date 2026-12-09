import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import { expectSvgExportMatrixLoss } from '../import/_fidelityMatrixWitnesses';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { contourCornerRadii } from '../../src/geometry/cornerKernel';

import { serializeNodeToSvg } from '../../src/svg-export';
import type { Fill } from '@repo/paint';
import {
  evaluateSvgTransform,
  firstTransformAttr,
  localCorners,
  mapPoint,
  parseViewBox,
} from './_svgTransformList';

const redFill: Fill = {
  paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
  opacity: 1,
  visible: true,
};

describe('serializeNodeToSvg — geometry', () => {
  it('serializes a rect with a solid fill (root drawn upright at origin)', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
      fills: { fills: [redFill] },
    });
    graph.addNode(rect);

    const { svg, report } = serializeNodeToSvg(graph, rect.id);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('<rect');
    expect(svg).toContain('width="100"');
    expect(svg).toContain('height="50"');
    expect(svg).toContain('fill="#ff0000"');
    // root transform stripped → viewBox is the node box at the origin
    expect(svg).toContain('viewBox="0 0 100 50"');
    // a faithful rect is a single vector outcome, no degradation
    expect(report.outcomes).toEqual([{ kind: 'vector', nodeId: rect.id }]);
  });

  it('serializes an ellipse node to <ellipse>', () => {
    const graph = createStandaloneSceneGraph();
    const ellipse = createNode('ellipse', {
      transform: { x: 0, y: 0, width: 60, height: 40, rotation: 0 },
      fills: { fills: [redFill] },
    });
    graph.addNode(ellipse);

    const { svg } = serializeNodeToSvg(graph, ellipse.id);
    expect(svg).toContain('<ellipse');
    expect(svg).toContain('cx="30"');
    expect(svg).toContain('rx="30"');
    expect(svg).toContain('ry="20"');
  });

  it('serializes a path node with an evenodd fill-rule to <path d>', () => {
    const graph = createStandaloneSceneGraph();
    const path = createNode('path', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      fills: { fills: [redFill] },
      path: {
        fillRule: 'evenodd',
        subPaths: [
          {
            closed: true,
            vertices: [
              {
                x: 0,
                y: 0,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
              {
                x: 50,
                y: 0,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
              {
                x: 25,
                y: 50,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
            ],
          },
        ],
      },
    });
    graph.addNode(path);

    const { svg } = serializeNodeToSvg(graph, path.id);
    expect(svg).toContain('<path');
    expect(svg).toContain('d="M 0 0 L 50 0 L 25 50 Z"');
    expect(svg).toContain('fill-rule="evenodd"');
  });

  it('emits a uniform corner radius as rect rx/ry', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      fills: { fills: [redFill] },
      cornerRadius: { cornerRadius: uniformValue(8) },
    });
    graph.addNode(rect);
    const { svg } = serializeNodeToSvg(graph, rect.id);
    expect(svg).toContain('rx="8"');
    expect(svg).toContain('ry="8"');
  });

  it('writes the corner the shape is DRAWN with, not one SVG will re-clamp per axis', () => {
    // `<rect rx ry>` carries SVG's OWN clamp, and it caps rx at half
    // the width and ry at half the height INDEPENDENTLY. A circular corner that
    // the short edge cuts would therefore export as an ellipse stretched along
    // the long one: on 100 × 300 asking 200, a 50 × 150 ellipse where the canvas
    // draws a circle of 50. So the reduced radius is written out here and SVG's
    // clamp is left with nothing to do.
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 300, rotation: 0 },
      fills: { fills: [redFill] },
      cornerRadius: { cornerRadius: uniformValue(200) },
    });
    graph.addNode(rect);

    const [drawn] = contourCornerRadii(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 300 },
        { x: 0, y: 300 },
      ],
      [200, 200, 200, 200],
    );
    expect(drawn).toBe(50);

    const { svg } = serializeNodeToSvg(graph, rect.id);
    expect(svg).toContain('rx="50" ry="50"');
    expect(svg).not.toContain('rx="200"');
  });
});

describe('serializeNodeToSvg — hierarchy & transforms', () => {
  it('nests a rotated child under a frame with a group transform', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 30, y: 40, width: 80, height: 40, rotation: 45 },
      fills: { fills: [redFill] },
    });
    graph.addNode(child, frame.id);

    const { svg } = serializeNodeToSvg(graph, frame.id);
    expect(svg).toContain(
      '<g transform="matrix(0.707107 0.707107 -0.707107 0.707107 55.858 17.574)">',
    );
  });

  /**
   * The viewBox and the drawn shape are ONE claim, and they used to be made by
   * two different converters.
   *
   * `unionBounds` sizes the viewBox by mapping each node's corners through
   * `nodeLocalAffine` — the canonical converter, shear included. The transform
   * attribute was written separately, in SVG's named operations, and carried no
   * shear at all. A sheared node therefore exported with a viewBox measured for
   * the parallelogram and a rectangle drawn upright inside it: the document
   * promised a box the content never reached, with no error anywhere.
   *
   * So this asserts the two agree, by evaluating the emitted attribute under
   * SVG's own grammar and mapping the child's corners through it. The check is
   * about GEOMETRY, not about notation — it says nothing about which functions
   * the attribute uses, and would survive another change of text form.
   *
   * Two things about the fixture are load-bearing, because a viewBox the SHEAR
   * does not decide would make this pass for the wrong reason:
   *
   *   - the sheared child STRICTLY CONTAINS the 10×10 root frame on all four
   *     sides, and the union is taken over the subtree (`contentsOnly: false`),
   *     so every edge of the viewBox is the child's and none is the frame's;
   *   - the shear is 40°, which widens a 100-tall box by 100·sin 40° ≈ 64 units
   *     — 54% of its own width, so an unsheared rect cannot be mistaken for a
   *     rounding difference.
   */
  it('draws a sheared node across the whole viewBox its shear sized', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(frame);
    const sheared = createNode('rect', {
      transform: {
        x: -50,
        y: -40,
        width: 120,
        height: 100,
        rotation: 0,
        skew: 40,
      },
      fills: { fills: [redFill] },
    });
    graph.addNode(sheared, frame.id);

    const { svg } = serializeNodeToSvg(graph, frame.id, {
      contentsOnly: false,
    });

    const drawn = localCorners(120, 100).map((corner) =>
      mapPoint(evaluateSvgTransform(firstTransformAttr(svg)), corner),
    );
    const viewBox = parseViewBox(svg);
    const xs = drawn.map((p) => p.x);
    const ys = drawn.map((p) => p.y);

    // The shear is what makes the box wider than the node, and by how much is
    // the whole reason `skewX` is the wrong notation: this model's Y axis is the
    // UNIT `(sin k, cos k)`, so the box widens by `h·sin k` and SHORTENS to
    // `h·cos k`. SVG's `skewX(k)` would send it to `(tan k, 1)` — the same
    // direction, `sec k` too long — widening by `h·tan k` and keeping the full
    // height. At 40° those differ by 20 units of width and 23 of height.
    const shear = (40 * Math.PI) / 180;
    expect(viewBox.w).toBeCloseTo(120 + 100 * Math.sin(shear), 3);
    expect(viewBox.h).toBeCloseTo(100 * Math.cos(shear), 3);

    expect(Math.min(...xs)).toBeCloseTo(viewBox.x, 3);
    expect(Math.min(...ys)).toBeCloseTo(viewBox.y, 3);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(viewBox.w, 3);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(viewBox.h, 3);
  });

  it('skips an invisible node', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    const hidden = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      appearance: { visible: false },
      fills: { fills: [redFill] },
    });
    graph.addNode(hidden, frame.id);

    const { svg } = serializeNodeToSvg(graph, frame.id);
    expect(svg).not.toContain('#ff0000');
  });

  it('emits a clipPath for a clip-content frame', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 120, height: 90, rotation: 0 },
      children: { clipContent: true },
    });
    graph.addNode(frame);
    const { svg } = serializeNodeToSvg(graph, frame.id);
    expect(svg).toContain('<clipPath id="clip0">');
    expect(svg).toContain('clip-path="url(#clip0)"');
  });

  it('contentsOnly:false expands the viewBox to the subtree union bounds', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    // a child overflowing the frame to the right/bottom
    const child = createNode('rect', {
      transform: { x: 80, y: 80, width: 60, height: 60, rotation: 0 },
      fills: { fills: [redFill] },
    });
    graph.addNode(child, frame.id);

    const { svg } = serializeNodeToSvg(graph, frame.id, {
      contentsOnly: false,
    });
    // union spans 0..140 on both axes
    expect(svg).toContain('viewBox="0 0 140 140"');
  });

  it('contentsOnly:false unions the transformed corners of a rotated descendant', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 90, y: 45, width: 20, height: 10, rotation: 90 },
      fills: { fills: [redFill] },
    });
    graph.addNode(child, frame.id);

    const { svg } = serializeNodeToSvg(graph, frame.id, {
      contentsOnly: false,
    });

    // Rotated about (100, 50), the child spans x=95..105 and y=40..60.
    expect(svg).toContain('viewBox="0 0 105 100"');
  });

  it('contentsOnly:false composes nested rotations in root-local space', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', {
      transform: { x: 200, y: 100, width: 100, height: 100, rotation: 30 },
    });
    graph.addNode(root);
    const parent = createNode('frame', {
      transform: { x: 80, y: 40, width: 40, height: 20, rotation: 90 },
    });
    graph.addNode(parent, root.id);
    const child = createNode('rect', {
      transform: { x: 30, y: 5, width: 20, height: 10, rotation: 0 },
      fills: { fills: [redFill] },
    });
    graph.addNode(child, parent.id);

    const { svg } = serializeNodeToSvg(graph, root.id, { contentsOnly: false });

    // Root rotation is stripped. The 90° parent maps its own box to x=90..110
    // and the child to x=95..105; union with the root remains 0..110 × 0..100.
    expect(svg).toContain('viewBox="0 0 110 100"');
  });

  it('contentsOnly:false unions the SHEARED corners of a skewed descendant', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0, skew: 45 },
      fills: { fills: [redFill] },
    });
    graph.addNode(child, frame.id);

    const { svg } = serializeNodeToSvg(graph, frame.id, {
      contentsOnly: false,
    });

    // At skew 45 the Y axis tilts to (sin 45, cos 45), so the box shears about
    // its own centre: the corners land at x = ∓35.355 and 64.645 / 135.355, and
    // y shrinks to 14.645..85.355. Union with the frame's own 100×100 box gives
    // x = -35.355..135.355 and y = 0..100.
    //
    // This is the assertion the deleted private converter could not satisfy: it
    // rebuilt the matrix from `rotation` alone, so it reported this child as an
    // upright 100×100 box and left the viewBox at "0 0 100 100" — no error, just
    // an export cropped through the shape.
    expect(svg).toContain('viewBox="-35.355 0 170.711 100"');
  });
});

describe('serializeNodeToSvg — node appearance blend modes', () => {
  const blendedRect = (blendMode: string) => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      appearance: { blendMode: blendMode as never },
      fills: { fills: [redFill] },
    });
    graph.addNode(rect);
    return serializeNodeToSvg(graph, rect.id);
  };

  const hasBlendOmit = (report: {
    outcomes: readonly { kind: string; reason?: { code: string } }[];
  }): boolean =>
    report.outcomes.some(
      (o) =>
        o.kind === 'omitted' && o.reason?.code === 'blend-mode-unsupported',
    );

  it('emits mix-blend-mode for a valid CSS blend keyword (multiply)', () => {
    const { svg, report } = blendedRect('multiply');
    expect(svg).toContain('mix-blend-mode:multiply');
    expect(hasBlendOmit(report)).toBe(false);
  });

  it('does NOT emit invalid CSS for linear-burn — reports it unsupported instead', () => {
    // `linear-burn` is a real engine/render-core mode but has NO CSS
    // mix-blend-mode keyword — emitting it would be invalid CSS the browser
    // silently drops. Never-silent: degrade with an omitted outcome, no style=.
    const { svg, report } = blendedRect('linear-burn');
    expect(svg).not.toContain('mix-blend-mode');
    const code = 'blend-mode-unsupported';
    const omittedCodes = report.outcomes.flatMap((outcome) =>
      outcome.kind === 'omitted' ? [outcome.reason.code] : [],
    );
    expect(omittedCodes).toEqual([code]);
    expectSvgExportMatrixLoss('blend-mode', code);
  });

  it('does NOT emit invalid CSS for linear-dodge — reports it unsupported instead', () => {
    const { svg, report } = blendedRect('linear-dodge');
    expect(svg).not.toContain('mix-blend-mode');
    expect(hasBlendOmit(report)).toBe(true);
  });
});

describe('serializeNodeToSvg — missing root', () => {
  it('returns an empty svg for an unknown id', () => {
    const graph = createStandaloneSceneGraph();
    const { svg } = serializeNodeToSvg(graph, 'nope');
    expect(svg).toContain('viewBox="0 0 0 0"');
  });
});

describe('serializeNodeToSvg — adversarial depth', () => {
  it('serializes a several-thousand-node valid chain without overflowing the JS stack', () => {
    const graph = createStandaloneSceneGraph();
    let parentId: string | undefined;
    for (let i = 0; i < 4_000; i++) {
      const node = createNode(i === 3_999 ? 'rect' : 'frame', {
        transform: { x: 1, y: 1, width: 10, height: 10, rotation: 0 },
        ...(i === 3_999 ? { fills: { fills: [redFill] } } : {}),
      });
      graph.addNode(node, parentId);
      parentId = node.id;
    }
    const rootId = graph.getRootIds()[0]!;
    const { svg } = serializeNodeToSvg(graph, rootId);
    expect(svg).toContain('fill="#ff0000"');
    expect(svg.length).toBeLessThan(2_000_000);
  });
});

it('namespaces SVG local references for embedding several exported shapes', () => {
  const graph = createStandaloneSceneGraph();
  const node = createNode('rect', {
    fills: {
      fills: [
        {
          visible: true,
          opacity: 1,
          paint: {
            type: 'linear-gradient',
            angle: 0,
            stops: [
              { id: 'a', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { id: 'b', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
          },
        },
      ],
    },
  });
  graph.addNode(node);
  const first = serializeNodeToSvg(graph, node.id, { idPrefix: 'first-' });
  const second = serializeNodeToSvg(graph, node.id, { idPrefix: 'second-' });
  expect(first.svg).toContain('id="first-grad0"');
  expect(first.svg).toContain('url(#first-grad0)');
  expect(second.svg).toContain('id="second-grad0"');
});
