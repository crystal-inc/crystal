import { uniformValue, perSideValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import {
  FIDELITY_FEATURES,
  ROUND_TRIP_STAGES,
  ROUND_TRIP_FIDELITY_MATRIX,
  fidelityCell,
  summarizeFidelity,
  type FidelityFeature,
} from '../../src/import/fidelityMatrix';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { uniformCornerRadius } from '../../src/nodes/components/CornerRadius';
import { serializeNodeToSvg } from '../../src/svg-export/serialize';
import { buildTextDocFragment } from '../../src/nodes/text/buildTextDocFragment';
import { type Fill } from '@repo/paint';
import type { ExportDegradationCode, ExportReport } from '../../src/export';
import { parseSvg } from '../../src/svg-import';
import {
  roundTrip,
  degradationCodes,
  allDegradationsTolerated,
} from './invariants/_roundTrip';
import {
  solidRectSvg,
  pathSvg,
  groupSvg,
  roundedRectSvg,
  uniformStrokeSvg,
  linearGradientSvg,
  radialGradientSvg,
  dropShadowSvg,
  mixedTextSvg,
} from './invariants/_fixtures';

const redFill: Fill = { paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }, opacity: 1, visible: true };
const black = { r: 0, g: 0, b: 0, a: 1 } as const;

const codesOf = (report: ExportReport): string[] => degradationCodes(report);

// ─────────────────────────────────────────────────────────────────────────────
// Totality + structural invariants (the matrix is complete + well-formed).
// ─────────────────────────────────────────────────────────────────────────────

describe('round-trip fidelity matrix — totality', () => {
  it('every feature maps BOTH stages', () => {
    for (const feature of FIDELITY_FEATURES) {
      for (const stage of ROUND_TRIP_STAGES) {
        expect(fidelityCell(feature, stage), `${feature}/${stage}`).toBeDefined();
      }
    }
  });

  it('the feature list and the matrix keys are the same set (no orphan / missing rows)', () => {
    expect([...FIDELITY_FEATURES].sort()).toEqual(Object.keys(ROUND_TRIP_FIDELITY_MATRIX).sort());
  });

  it('every cell is a valid status; degraded/unsupported cells name a reason + a TODO(owner)', () => {
    const todoPattern = /^TODO\([a-z-]+\):\s+\S/;
    for (const feature of FIDELITY_FEATURES) {
      for (const stage of ROUND_TRIP_STAGES) {
        const cell = fidelityCell(feature, stage);
        expect(['supported', 'degraded', 'unsupported']).toContain(cell.status);
        if (cell.status === 'supported') {
          expect(cell, `${feature}/${stage}`).toEqual({ status: 'supported' });
        } else {
          expect(cell.reason.length, `${feature}/${stage} reason`).toBeGreaterThan(0);
          expect(cell.todo, `${feature}/${stage} todo`).toMatch(todoPattern);
        }
      }
    }
  });

  it('summarizeFidelity totals equal the cell count (2 stages × feature count)', () => {
    const tally = summarizeFidelity();
    const total = tally.supported + tally.degraded + tally.unsupported;
    expect(total).toBe(FIDELITY_FEATURES.length * ROUND_TRIP_STAGES.length);
    // sanity: the matrix is a mix — not all one status.
    expect(tally.supported).toBeGreaterThan(0);
    expect(tally.degraded).toBeGreaterThan(0);
    expect(tally.unsupported).toBeGreaterThan(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Observation — supported cells have a passing round-trip / export fixture.
// ─────────────────────────────────────────────────────────────────────────────

/** Round-trip fixtures for features whose support is provable via an input SVG. */
const ROUND_TRIP_FIXTURES: Partial<Record<FidelityFeature, string>> = {
  'node-frame': solidRectSvg({ w: 100, h: 100, rw: 40, rh: 40, fill: '#ff0000' }),
  'node-group': groupSvg({ w: 120, h: 120, dx: 20, dy: 20, rw: 40, rh: 40, fill: '#00ff00' }),
  'node-path': pathSvg({ w: 60, h: 60, a: 40, b: 40, fill: '#123456' }),
  'paint-solid': solidRectSvg({ w: 80, h: 80, rw: 40, rh: 40, fill: '#abcdef' }),
  'paint-linear-gradient': linearGradientSvg({ w: 80, h: 80, colors: ['#ff0000', '#0000ff'] }),
  'paint-radial-gradient': radialGradientSvg({ w: 80, h: 80, colors: ['#ffffff', '#000000'] }),
  'stroke-uniform': uniformStrokeSvg({ w: 80, h: 80, rw: 50, rh: 50, stroke: '#333333', width: 3 }),
  'corner-radius': roundedRectSvg({ w: 80, h: 80, rw: 50, rh: 50, r: 8, fill: '#00ffff' }),
  'effect-drop-shadow': dropShadowSvg({ w: 100, h: 100, rw: 50, rh: 50, fill: '#ff8800', dx: 3, dy: 3 }),
  'effect-layer-blur': `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><defs><filter id="b"><feGaussianBlur stdDeviation="3"/></filter></defs><rect x="10" y="10" width="50" height="50" fill="#ff0000" filter="url(#b)"/></svg>`,
  'text-content': mixedTextSvg({ w: 200, h: 60, boldColor: '#ff0000', normalColor: '#0000ff' }),
  'text-runs': mixedTextSvg({ w: 200, h: 60, boldColor: '#112233', normalColor: '#445566' }),
  'text-paragraph-align': `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><text x="100" y="30" font-size="16" text-anchor="middle" fill="#000000">Centered</text></svg>`,
};

describe('round-trip fidelity matrix — supported cells have a passing round-trip fixture', () => {
  for (const [feature, svg] of Object.entries(ROUND_TRIP_FIXTURES) as [FidelityFeature, string][]) {
    it(`${feature} round-trips with no untolerated loss`, async () => {
      const rt = await roundTrip(svg);
      // the fixture actually exercises a supported stage in the matrix.
      const cell = ROUND_TRIP_FIDELITY_MATRIX[feature];
      expect(cell['svg-import'].status === 'supported' || cell['svg-export'].status === 'supported').toBe(true);
      // and it round-trips without introducing a non-tolerated degradation.
      expect(allDegradationsTolerated(rt.report1)).toBe(true);
      expect(allDegradationsTolerated(rt.report2)).toBe(true);
    });
  }
});

/**
 * Export-only SUPPORTED features (engine concepts SVG can't feed as input, so a
 * round trip can't exercise them): build the scene directly, export, assert the
 * node is a FAITHFUL vector outcome (no degradation attributed to it).
 */
describe('round-trip fidelity matrix — export-only supported cells are faithful', () => {
  it('stroke-per-side exports faithfully (a border-region path, no degradation)', () => {
    expect(fidelityCell('stroke-per-side', 'svg-export').status).toBe('supported');
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 60, height: 60, rotation: 0 },
      fills: { fills: [] },
      strokes: {
        strokes: [
          { paint: { type: 'solid', color: black }, weight: perSideValue({ top: 4, right: 2, bottom: 4, left: 2 }), opacity: 1, position: 'inside', visible: true },
        ],
      },
    });
    graph.addNode(rect);
    const { svg, report } = serializeNodeToSvg(graph, rect.id);
    expect(svg).toContain('fill-rule="evenodd"');
    expect(codesOf(report)).toEqual([]);
  });

  it('effect-inner-shadow exports faithfully (an SVG filter recipe, no degradation)', () => {
    expect(fidelityCell('effect-inner-shadow', 'svg-export').status).toBe('supported');
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 60, height: 60, rotation: 0 },
      fills: { fills: [redFill] },
      effects: { effects: [{ type: 'innerShadow', visible: true, radius: 4, offset: { x: 2, y: 2 }, color: black }] },
    });
    graph.addNode(rect);
    const { svg, report } = serializeNodeToSvg(graph, rect.id);
    expect(svg).toContain('<filter');
    expect(codesOf(report)).toEqual([]);
  });

  it('node-rect/ellipse/polygon-star export as faithful primitive vectors', () => {
    for (const feature of ['node-rect', 'node-ellipse', 'node-polygon-star'] as const) {
      expect(fidelityCell(feature, 'svg-export').status).toBe('supported');
    }
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 40, height: 30, rotation: 0 }, fills: { fills: [redFill] } });
    const ellipse = createNode('ellipse', { transform: { x: 50, y: 0, width: 40, height: 30, rotation: 0 }, fills: { fills: [redFill] } });
    const star = createNode('star', { transform: { x: 0, y: 50, width: 40, height: 40, rotation: 0 }, radialShape: { pointCount: 5, innerRatio: 0.5 }, fills: { fills: [redFill] } });
    graph.addNode(rect);
    graph.addNode(ellipse);
    graph.addNode(star);
    for (const id of [rect.id, ellipse.id, star.id]) {
      expect(codesOf(serializeNodeToSvg(graph, id).report)).toEqual([]);
    }
  });

  it('clip-content exports a faithful clipPath (no degradation)', () => {
    expect(fidelityCell('clip-content', 'svg-export').status).toBe('supported');
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 80, height: 80, rotation: 0 }, children: { clipContent: true } });
    graph.addNode(frame);
    const { svg, report } = serializeNodeToSvg(graph, frame.id);
    expect(svg).toContain('<clipPath');
    expect(codesOf(report)).toEqual([]);
  });

  it('node-image imports as an image node (supported import)', async () => {
    expect(fidelityCell('node-image', 'svg-import').status).toBe('supported');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><image href="data:image/png;base64,AAAA" x="0" y="0" width="80" height="60"/></svg>`;
    const { tree } = await parseSvg(svg);
    const child = (tree as { _children?: { type: string }[] })._children?.[0];
    expect(child?.type).toBe('image');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Observation — degraded/unsupported EXPORT cells match the exporter's OBSERVED
// degradation code, and the matrix reason names that code.
// ─────────────────────────────────────────────────────────────────────────────

interface LossScene {
  readonly code: ExportDegradationCode;
  readonly build: () => { graph: ReturnType<typeof createStandaloneSceneGraph>; id: string };
}

const EXPORT_LOSS: Partial<Record<FidelityFeature, LossScene>> = {
  'node-line-arrow': {
    code: 'arrowhead-unsupported',
    build: () => {
      const graph = createStandaloneSceneGraph();
      const arrow = createNode('arrow', {
        transform: { x: 0, y: 0, width: 100, height: 0, rotation: 0 },
        points: { points: [[0, 0], [100, 0]] },
        arrowheads: { startArrowhead: 'none', endArrowhead: 'arrow' },
        strokes: { strokes: [{ paint: { type: 'solid', color: black }, weight: uniformValue(2), opacity: 1, position: 'center', visible: true }] },
      });
      graph.addNode(arrow);
      return { graph, id: arrow.id };
    },
  },
  'node-image': {
    code: 'image-attributes-dropped',
    build: () => {
      const graph = createStandaloneSceneGraph();
      const img = createNode('image', {
        transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
        image: { src: 'data:image/png;base64,AAAA', fit: 'cover' },
      });
      graph.addNode(img);
      return { graph, id: img.id };
    },
  },
  'paint-angular-gradient': {
    code: 'angular-gradient-flattened',
    build: () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 60, height: 60, rotation: 0 },
        fills: { fills: [{ paint: { type: 'angular-gradient', center: { x: 0.5, y: 0.5 }, angle: 0, stops: [{ id: 'a', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { id: 'b', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }] }, opacity: 1, visible: true }] },
      });
      graph.addNode(rect);
      return { graph, id: rect.id };
    },
  },
  'paint-diamond-gradient': {
    code: 'diamond-gradient-flattened',
    build: () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 60, height: 60, rotation: 0 },
        fills: { fills: [{ paint: { type: 'diamond-gradient', center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 }, stops: [{ id: 'a', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { id: 'b', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }] }, opacity: 1, visible: true }] },
      });
      graph.addNode(rect);
      return { graph, id: rect.id };
    },
  },
  'stroke-alignment': {
    code: 'stroke-alignment-approximated',
    build: () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
        fills: { fills: [] },
        strokes: { strokes: [{ paint: { type: 'solid', color: black }, weight: uniformValue(2), opacity: 1, position: 'inside', visible: true }] },
      });
      graph.addNode(rect);
      return { graph, id: rect.id };
    },
  },
  'corner-smoothing': {
    code: 'squircle-approximated',
    build: () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
        fills: { fills: [redFill] },
        cornerRadius: { cornerRadius: uniformCornerRadius(8) },
        cornerSmoothing: { cornerSmoothing: 0.6 },
      });
      graph.addNode(rect);
      return { graph, id: rect.id };
    },
  },
  'effect-background-blur': {
    code: 'backdrop-unsupported',
    build: () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
        effects: { effects: [{ type: 'backgroundBlur', visible: true, radius: 8 }] },
      });
      graph.addNode(rect);
      return { graph, id: rect.id };
    },
  },
  'blend-mode': {
    code: 'blend-mode-unsupported',
    build: () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
        appearance: { blendMode: 'linear-burn' as never },
        fills: { fills: [redFill] },
      });
      graph.addNode(rect);
      return { graph, id: rect.id };
    },
  },
  'text-content': {
    code: 'text-unpositioned',
    build: () => {
      const graph = createStandaloneSceneGraph();
      const doc = buildTextDocFragment([{ runs: [{ text: 'Hi', marks: [{ type: 'fontSize', attrs: { value: 16 } }] }] }]);
      const textNode = createNode('text', { transform: { x: 0, y: 0, width: 80, height: 40, rotation: 0 } });
      const text = textNode.components.text;
      if (!text) throw new Error('expected default text component');
      text.doc = doc;
      graph.addNode(textNode);
      return { graph, id: textNode.id };
    },
  },
};

describe('round-trip fidelity matrix — export loss cells match the observed degradation code', () => {
  for (const [feature, loss] of Object.entries(EXPORT_LOSS) as [FidelityFeature, LossScene][]) {
    it(`${feature} export emits ${loss.code} and the matrix reason names it`, () => {
      const cell = fidelityCell(feature, 'svg-export');
      // the matrix classifies it as a loss (degraded or unsupported)…
      expect(cell.status === 'degraded' || cell.status === 'unsupported').toBe(true);
      if (cell.status !== 'supported') {
        // …and the cell's reason names the exact degradation code (matrix ↔ code link).
        expect(cell.reason).toContain(loss.code);
      }
      // …and the exporter actually emits that code (observed behaviour).
      const { graph, id } = loss.build();
      expect(codesOf(serializeNodeToSvg(graph, id).report)).toContain(loss.code);
    });
  }
});
