import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import { type Fill } from '@repo/paint';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { buildTextDocFragment } from '../../src/nodes/text/buildTextDocFragment';
import { uniformCornerRadius } from '../../src/nodes/components/CornerRadius';
import { serializeNodeToSvg } from '../../src/svg-export/serialize';
import type { TextGeometryProvider } from '../../src/svg-export/types';
import type { ExportElementOutcome, ExportReport } from '../../src/export';

/**
 * Fidelity fixtures for the canonical SVG serializer, asserting the PER-ELEMENT
 * {@link ExportReport} contract (Task 5.2a). Every faithful element is a `vector`
 * outcome; every genuinely-dropped feature is an `omitted` outcome carrying a
 * closed `ExportDegradation` reason (never-silent). Still-drawn approximations
 * the pure engine can't bake but CAN draw as a representative substitute
 * (inside/outside stroke as a centered stroke, corner-smoothing as a plain
 * rounded corner) are `approximated` outcomes — the element is DRAWN but the
 * fidelity loss is REPORTED (never-silent), distinct from a faithful `vector`.
 */

const redFill: Fill = { paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }, opacity: 1, visible: true };

const kinds = (report: ExportReport): string[] => report.outcomes.map((o) => o.kind);
const omittedReasons = (report: ExportReport): string[] =>
  report.outcomes.filter((o): o is Extract<ExportElementOutcome, { kind: 'omitted' }> => o.kind === 'omitted').map(
    (o) => o.reason.code,
  );
const approximatedReasons = (report: ExportReport): string[] =>
  report.outcomes
    .filter((o): o is Extract<ExportElementOutcome, { kind: 'approximated' }> => o.kind === 'approximated')
    .map((o) => o.reason.code);

describe('SVG fidelity — faithful vector outcomes', () => {
  it('a plain solid-fill rect is a single vector outcome (no degradation)', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 }, fills: { fills: [redFill] } });
    graph.addNode(rect);

    const { svg, report } = serializeNodeToSvg(graph, rect.id);
    expect(svg).toContain('fill="#ff0000"');
    expect(report.outcomes).toEqual([{ kind: 'vector', nodeId: rect.id }]);
  });

  it('linear + radial gradients are faithful vector (a <defs> ref, no degradation)', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 80, height: 80, rotation: 0 },
      fills: {
        fills: [
          { paint: { type: 'linear-gradient', angle: 90, stops: [{ id: 's0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { id: 's1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }] }, opacity: 1, visible: true },
        ],
      },
    });
    graph.addNode(rect);
    const { svg, report } = serializeNodeToSvg(graph, rect.id);
    expect(svg).toContain('<linearGradient');
    expect(report.outcomes).toEqual([{ kind: 'vector', nodeId: rect.id }]);
  });

  it('a polygon serializes to a faithful vector <path>', () => {
    const graph = createStandaloneSceneGraph();
    const polygon = createNode('polygon', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 5 }, fills: { fills: [redFill] } });
    graph.addNode(polygon);
    const { svg, report } = serializeNodeToSvg(graph, polygon.id);
    expect(svg).toContain('<path');
    expect(report.outcomes).toEqual([{ kind: 'vector', nodeId: polygon.id }]);
  });
});

describe('SVG fidelity — approximated (still-drawn but lossy) features', () => {
  it('an inside stroke is drawn as a centered stroke AND reported approximated + stroke-alignment-approximated', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      fills: { fills: [] },
      strokes: { strokes: [{ paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(2), opacity: 1, position: 'inside', visible: true }] },
    });
    graph.addNode(rect);
    const { svg, report } = serializeNodeToSvg(graph, rect.id);
    // still DRAWN — the centered stroke geometry is present…
    expect(svg).toContain('stroke-width="2"');
    // …but the alignment loss is REPORTED (never-silent), as an approximated outcome.
    expect(report.outcomes).toEqual([
      { kind: 'approximated', nodeId: rect.id, reason: { code: 'stroke-alignment-approximated', detail: expect.any(String) } },
    ]);
  });

  it('an outside stroke is likewise reported approximated + stroke-alignment-approximated', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      fills: { fills: [] },
      strokes: { strokes: [{ paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(3), opacity: 1, position: 'outside', visible: true }] },
    });
    graph.addNode(rect);
    const { svg, report } = serializeNodeToSvg(graph, rect.id);
    expect(svg).toContain('stroke-width="3"');
    expect(approximatedReasons(report)).toEqual(['stroke-alignment-approximated']);
  });

  it('corner smoothing (squircle) is drawn as a plain rounded rect AND reported approximated + squircle-approximated', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      fills: { fills: [redFill] },
      cornerRadius: { cornerRadius: uniformCornerRadius(8) },
      cornerSmoothing: { cornerSmoothing: 0.6 },
    });
    graph.addNode(rect);
    const { svg, report } = serializeNodeToSvg(graph, rect.id);
    // still DRAWN — the rounded-rect geometry is present…
    expect(svg).toContain('rx="8"');
    // …but the squircle loss is REPORTED as an approximated outcome.
    expect(report.outcomes).toEqual([
      { kind: 'approximated', nodeId: rect.id, reason: { code: 'squircle-approximated', detail: expect.any(String) } },
    ]);
  });
});

describe('SVG fidelity — omitted (dropped) features', () => {
  it('an angular gradient fill is OMITTED (dropped, not flattened) + angular-gradient-flattened', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 60, height: 60, rotation: 0 },
      fills: { fills: [{ paint: { type: 'angular-gradient', center: { x: 0.5, y: 0.5 }, angle: 0, stops: [{ id: 's0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { id: 's1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }] }, opacity: 1, visible: true }] },
    });
    graph.addNode(rect);
    const { svg, report } = serializeNodeToSvg(graph, rect.id);
    // dropped — no solid substitute, no gradient def
    expect(svg).toContain('fill="none"');
    expect(svg).not.toContain('url(');
    expect(report.outcomes).toEqual([{ kind: 'omitted', nodeId: rect.id, reason: { code: 'angular-gradient-flattened', detail: expect.any(String) } }]);
  });

  it('a diamond gradient fill is OMITTED + diamond-gradient-flattened', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 60, height: 60, rotation: 0 },
      fills: { fills: [{ paint: { type: 'diamond-gradient', center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 }, stops: [{ id: 's0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { id: 's1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }] }, opacity: 1, visible: true }] },
    });
    graph.addNode(rect);
    const { report } = serializeNodeToSvg(graph, rect.id);
    expect(omittedReasons(report)).toEqual(['diamond-gradient-flattened']);
  });

  it('a backgroundBlur effect is OMITTED + backdrop-unsupported', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, effects: { effects: [{ type: 'backgroundBlur', visible: true, radius: 8 }] } });
    graph.addNode(rect);
    const { report } = serializeNodeToSvg(graph, rect.id);
    expect(omittedReasons(report)).toEqual(['backdrop-unsupported']);
  });

  it('a non-CSS node blend mode is OMITTED + blend-mode-unsupported', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, appearance: { blendMode: 'linear-burn' as never }, fills: { fills: [redFill] } });
    graph.addNode(rect);
    const { svg, report } = serializeNodeToSvg(graph, rect.id);
    expect(svg).not.toContain('mix-blend-mode');
    expect(omittedReasons(report)).toEqual(['blend-mode-unsupported']);
  });

  it('arrowheads are OMITTED + arrowhead-unsupported', () => {
    const graph = createStandaloneSceneGraph();
    const arrow = createNode('arrow', {
      transform: { x: 0, y: 0, width: 100, height: 0, rotation: 0 },
      points: { points: [[0, 0], [100, 0]] },
      arrowheads: { startArrowhead: 'none', endArrowhead: 'arrow' },
      strokes: { strokes: [{ paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(2), opacity: 1, position: 'center', visible: true }] },
    });
    graph.addNode(arrow);
    const { report } = serializeNodeToSvg(graph, arrow.id);
    expect(omittedReasons(report)).toContain('arrowhead-unsupported');
  });

  it('every dropped image attribute is its own omitted image-attributes-dropped outcome', () => {
    const graph = createStandaloneSceneGraph();
    const img = createNode('image', {
      transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
      image: {
        src: 'data:image/png;base64,AAAA',
        fit: 'cover',
        adjustments: { exposure: 0.3, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0 },
        cropTransform: [1, 0, 0.1, 0, 1, 0],
        tileScale: 2,
      },
    });
    graph.addNode(img);
    const { report } = serializeNodeToSvg(graph, img.id);
    // 4 dropped attributes = 4 omitted outcomes for the same node.
    expect(omittedReasons(report)).toEqual([
      'image-attributes-dropped',
      'image-attributes-dropped',
      'image-attributes-dropped',
      'image-attributes-dropped',
    ]);
    expect(report.outcomes.every((o) => o.nodeId === img.id)).toBe(true);
  });
});

describe('SVG fidelity — text', () => {
  const provider: TextGeometryProvider = {
    getPositionedText: () => [
      { x: 0, baseline: 16, runs: [{ xOffset: 0, text: 'Hello', fontFamily: 'Inter', fontSize: 16, fontWeight: 400, fontStyle: 'normal', fill: '#111111' }] },
    ],
  };

  it('positioned text (provider) is faithful vector', () => {
    const graph = createStandaloneSceneGraph();
    const textNode = createNode('text', { transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } });
    graph.addNode(textNode);
    const { report } = serializeNodeToSvg(graph, textNode.id, { text: provider });
    expect(report.outcomes).toEqual([{ kind: 'vector', nodeId: textNode.id }]);
  });

  it('unpositioned text (headless, no provider) is OMITTED + text-unpositioned', () => {
    const graph = createStandaloneSceneGraph();
    const textNode = createNode('text', { transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } });
    graph.addNode(textNode);
    const { report } = serializeNodeToSvg(graph, textNode.id);
    expect(omittedReasons(report)).toEqual(['text-unpositioned']);
  });
});

describe('SVG fidelity — escaping', () => {
  it('escapes XML-special characters in positioned run text and attribute names', () => {
    const graph = createStandaloneSceneGraph();
    const textNode = createNode('text', { transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } });
    graph.addNode(textNode);
    const provider: TextGeometryProvider = {
      getPositionedText: () => [
        {
          x: 0,
          baseline: 16,
          runs: [{ xOffset: 0, text: 'A <b> & "q"', fontFamily: '"Weird" & Font', fontSize: 16, fontWeight: 400, fontStyle: 'normal', fill: '#000000' }],
        },
      ],
    };
    const { svg } = serializeNodeToSvg(graph, textNode.id, { text: provider });
    // text content: < & > escaped, quotes left as-is inside element text
    expect(svg).toContain('A &lt;b&gt; &amp; "q"</tspan>');
    // attribute value: quotes AND ampersand escaped
    expect(svg).toContain('font-family="&quot;Weird&quot; &amp; Font"');
    // never leaks a raw unescaped tag from user content
    expect(svg).not.toContain('<b>');
  });

  it('escapes XML-special characters in the headless plain-text fallback', () => {
    const graph = createStandaloneSceneGraph();
    const doc = buildTextDocFragment([{ runs: [{ text: 'x < y && z', marks: [] }] }]);
    const textNode = createNode('text', { transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } });
    const text = textNode.components.text;
    if (!text) throw new Error('expected default text component');
    text.doc = doc;
    graph.addNode(textNode);
    const { svg } = serializeNodeToSvg(graph, textNode.id);
    expect(svg).toContain('x &lt; y &amp;&amp; z');
    expect(svg).not.toContain('< y');
  });
});

describe('SVG fidelity — scene-traversal order', () => {
  it('reports outcomes depth-first: parent, then children in order', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } });
    graph.addNode(frame);
    const faithful = createNode('rect', { transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, fills: { fills: [redFill] } });
    graph.addNode(faithful, frame.id);
    const dropped = createNode('rect', {
      transform: { x: 60, y: 0, width: 40, height: 40, rotation: 0 },
      fills: { fills: [{ paint: { type: 'angular-gradient', center: { x: 0.5, y: 0.5 }, angle: 0, stops: [{ id: 's0', position: 0, color: { r: 1, g: 1, b: 1, a: 1 } }, { id: 's1', position: 1, color: { r: 0, g: 0, b: 0, a: 1 } }] }, opacity: 1, visible: true }] },
    });
    graph.addNode(dropped, frame.id);

    const { report } = serializeNodeToSvg(graph, frame.id);
    expect(report.outcomes.map((o) => o.nodeId)).toEqual([frame.id, faithful.id, dropped.id]);
    expect(kinds(report)).toEqual(['vector', 'vector', 'omitted']);
  });

  it('an invisible node produces no outcome', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(frame);
    const hidden = createNode('rect', { transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, appearance: { visible: false }, fills: { fills: [redFill] } });
    graph.addNode(hidden, frame.id);
    const { report } = serializeNodeToSvg(graph, frame.id);
    expect(report.outcomes.map((o) => o.nodeId)).toEqual([frame.id]);
  });
});
