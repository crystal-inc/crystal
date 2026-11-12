/**
 * Round-trip test support (NON-runnable — underscore-prefixed per
 * `.oneagent/rules/testing-conventions.md`). Shared by the round-trip property
 * and the fidelity-matrix observation test.
 *
 * The loop under test: `parseSvg → serializeNodeToSvg → parseSvg → serializeNodeToSvg`.
 * The importer normalizes every SVG into engine nodes (basic shapes → path nodes,
 * `<text>` → native text) and the exporter re-emits them, so the FIRST export is
 * already the canonical form. The invariants therefore compare the SECOND round to
 * the FIRST (import→export→import→export converges) rather than to the raw input.
 */

import { parseSvg } from '../../../src/svg-import';
import { attachTransientChildren } from '../../../src/svg-import/attachTransientChildren';
import { serializeNodeToSvg } from '../../../src/svg-export/serialize';
import { createStandaloneSceneGraph } from '../../../src/testing';
import type { SceneGraph } from '../../../src/scene/SceneGraph';
import { hasComponent } from '../../../src/nodes/guards';
import { textFragmentToPmJson } from '../../../src/nodes/text/textDocFragment';
import { getNodeWorldBounds } from '../../../src/geometry';
import type { BaseNode } from '../../../src/nodes/types';
import type { Paint } from '@repo/paint';
import type { ExportReport, ExportElementOutcome } from '../../../src/export';

/**
 * The EXPLICIT allow-list of export degradations the round trip tolerates. A
 * degradation code the exporter emits that is NOT here fails the property — the
 * never-silent regression guard. Everything here is an audited, documented loss:
 * gradients with no SVG vector form, non-center stroke alignment, squircle
 * smoothing, coarse text box, non-CSS blend modes, endpoints, image adjustments,
 * backdrop blur.
 */
export const TOLERATED_ROUND_TRIP_DEGRADATIONS: ReadonlySet<string> = new Set([
  'stroke-alignment-approximated',
  'squircle-approximated',
  'angular-gradient-flattened',
  'diamond-gradient-flattened',
  'text-unpositioned',
  'blend-mode-unsupported',
  'arrowhead-unsupported',
  'image-attributes-dropped',
  'backdrop-unsupported',
]);

/** Parse an SVG string and insert the whole tree into a fresh standalone graph. */
export async function importSvgToGraph(svg: string): Promise<{ graph: SceneGraph; rootId: string }> {
  const graph = createStandaloneSceneGraph();
  const { tree } = await parseSvg(svg);
  graph.addNode(tree);
  attachTransientChildren(graph, tree, tree.id);
  return { graph, rootId: tree.id };
}

export interface RoundTripResult {
  readonly svg1: string;
  readonly report1: ExportReport;
  readonly svg2: string;
  readonly report2: ExportReport;
  readonly graph1: SceneGraph;
  readonly rootId1: string;
  readonly graph2: SceneGraph;
  readonly rootId2: string;
}

/** Run the full import→export→import→export loop on a source SVG. */
export async function roundTrip(svg0: string): Promise<RoundTripResult> {
  const first = await importSvgToGraph(svg0);
  const { svg: svg1, report: report1 } = serializeNodeToSvg(first.graph, first.rootId);
  const second = await importSvgToGraph(svg1);
  const { svg: svg2, report: report2 } = serializeNodeToSvg(second.graph, second.rootId);
  return {
    svg1,
    report1,
    svg2,
    report2,
    graph1: first.graph,
    rootId1: first.rootId,
    graph2: second.graph,
    rootId2: second.rootId,
  };
}

/** The degradation reason codes a report carries (omitted + approximated). */
export function degradationCodes(report: ExportReport): string[] {
  return report.outcomes
    .filter(
      (o): o is Extract<ExportElementOutcome, { kind: 'omitted' | 'approximated' }> =>
        o.kind === 'omitted' || o.kind === 'approximated',
    )
    .map((o) => o.reason.code)
    .sort();
}

/** True when every degradation the report carries is in the tolerated allow-list. */
export function allDegradationsTolerated(report: ExportReport): boolean {
  return degradationCodes(report).every((code) => TOLERATED_ROUND_TRIP_DEGRADATIONS.has(code));
}

/**
 * A tolerant SEMANTIC digest of a scene's VISIBLE content — the fixed point the
 * round trip converges to. Deliberately invariant to the two structural
 * non-convergences the SVG round trip has by design:
 *   - a fill-less container (the root frame) emits an invisible `fill="none"`
 *     rect that re-imports as a path → excluded (only PAINTED leaves count);
 *   - a frame demotes to a group + nests one level deeper each round → world
 *     bounds are absolute, so a leaf's painted position is stable regardless.
 *
 * Text is digested by its RUNS (text + marks), NOT its box: the text box is an
 * explicitly-tolerated coarse approximation that drifts, while runs + marks are
 * stable.
 */
export interface SceneDigest {
  /** `bounds|fills|strokes` per painted, non-text leaf, sorted. */
  readonly shapes: string[];
  /** `text|marks` per run across all text nodes, sorted. */
  readonly texts: string[];
}

/** One text run's stable digest: its text plus its sorted `type=value` marks. */
export interface RunDigest {
  readonly text: string;
  readonly marks: string;
}

const round = (n: number, dp = 2): number => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

function paintDigest(paint: Paint): string {
  switch (paint.type) {
    case 'solid': {
      const c = paint.color;
      return `solid:${round(c.r, 3)},${round(c.g, 3)},${round(c.b, 3)},${round(c.a, 3)}`;
    }
    // Gradient AXIS geometry (angle / center / radius) round-trips through trig and
    // is drift-prone; the STOPS are the fill content and converge exactly (hex).
    case 'linear-gradient':
    case 'radial-gradient':
    case 'angular-gradient':
    case 'diamond-gradient': {
      const stops = paint.stops
        .map((s) => `${round(s.position, 2)}:${round(s.color.r, 3)},${round(s.color.g, 3)},${round(s.color.b, 3)},${round(s.color.a, 3)}`)
        .join('/');
      return `${paint.type}:${stops}`;
    }
    case 'image':
      return `image:${paint.imageHash}`;
    case 'program':
      return `program:${paint.programId}`;
  }
}

function shapePaintsDigest(node: BaseNode): { fills: string; strokes: string } | null {
  const fills = hasComponent(node, 'fills')
    ? node.components.fills.fills.filter((f) => f.visible).map((f) => paintDigest(f.paint))
    : [];
  const strokes = hasComponent(node, 'strokes')
    ? node.components.strokes.strokes.filter((s) => s.visible).map((s) => paintDigest(s.paint))
    : [];
  if (fills.length === 0 && strokes.length === 0) return null;
  return { fills: fills.join('&'), strokes: strokes.join('&') };
}

/**
 * Digest a scene into its visible painted shapes + text runs. Compared between the
 * two rounds, `deepEqual` (with the bounds rounded) is the convergence assertion.
 */
export function sceneDigest(graph: SceneGraph, rootId: string): SceneDigest {
  const shapes: string[] = [];
  const texts: string[] = [];
  const visit = (id: string): void => {
    const node = graph.getNode(id);
    if (node) {
      if (hasComponent(node, 'text')) {
        const runs: RunDigest[] = [];
        collectTextRuns(node.components.text.doc, runs);
        for (const r of runs) texts.push(`${r.text}|${r.marks}`);
      } else {
        const paints = shapePaintsDigest(node);
        if (paints) {
          const b = getNodeWorldBounds(graph, id);
          const box = `${round(b.x, 1)},${round(b.y, 1)},${round(b.width, 1)},${round(b.height, 1)}`;
          shapes.push(`${box}|F:${paints.fills}|S:${paints.strokes}`);
        }
      }
    }
    for (const childId of graph.getChildIds(id)) visit(childId);
  };
  visit(rootId);
  shapes.sort();
  texts.sort();
  return { shapes, texts };
}

function asRecord(node: unknown): Record<string, unknown> | null {
  return typeof node === 'object' && node !== null ? (node as Record<string, unknown>) : null;
}

/** Every text run in a scene, digested to `{ text, marks }`, in traversal order. */
export function textRunsOf(graph: SceneGraph, rootId: string): RunDigest[] {
  const runs: RunDigest[] = [];
  const visit = (id: string): void => {
    const node = graph.getNode(id);
    if (!node) return;
    if (hasComponent(node, 'text')) {
      collectTextRuns(node.components.text.doc, runs);
    }
    for (const childId of graph.getChildIds(id)) visit(childId);
  };
  visit(rootId);
  return runs;
}

function collectTextRuns(doc: unknown, out: RunDigest[]): void {
  let json: unknown;
  try {
    json = textFragmentToPmJson(doc as Parameters<typeof textFragmentToPmJson>[0]);
  } catch {
    return;
  }
  const walk = (node: unknown): void => {
    const rec = asRecord(node);
    if (!rec) return;
    if (typeof rec.text === 'string') {
      const marks = Array.isArray(rec.marks) ? rec.marks : [];
      const digest = marks
        .map((m) => {
          const mr = asRecord(m);
          const type = mr && typeof mr.type === 'string' ? mr.type : '?';
          const attrs = asRecord(mr?.attrs);
          return `${type}=${JSON.stringify(attrs ? attrs.value : undefined)}`;
        })
        .sort()
        .join(',');
      out.push({ text: rec.text, marks: digest });
      return;
    }
    if (Array.isArray(rec.content)) for (const child of rec.content) walk(child);
  };
  walk(json);
}
