/**
 * The shared WRITING half of the TypeScript/Rust corner-geometry corpora.
 *
 * One kernel rounds the corners of both shape families that have them — the
 * rectangle and the radial polygon/star — so both corpora carry the same
 * expected-contour shape, are rounded to the same precision and are compared
 * with the same tolerance. Held in one place so the two cannot drift into
 * agreeing about different things; `packages/render-core/tests/support/
 * corner_corpus.rs` is its reading counterpart on the other side.
 *
 * Support module, not a suite: the `_` prefix keeps it out of vitest's
 * discovery glob (see `.oneagent/rules/testing-conventions.md`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect } from 'vitest';
import type { PathVertex, SubPath } from '../../src/nodes/types';

/** Absolute slack when comparing a coordinate against its oracle. */
export const CORPUS_EPS_ABS = 1e-4;
/** Relative slack, added to {@link CORPUS_EPS_ABS} in proportion to the value. */
export const CORPUS_EPS_REL = 1e-5;

/** A corner-free vertex, for the hand-derived oracles. */
export function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

/** A vertex with independent handles, for the hand-derived oracles. */
export function asymmetricVertex(
  x: number,
  y: number,
  handleIn: { x: number; y: number } | null,
  handleOut: { x: number; y: number } | null,
): PathVertex {
  return { x, y, handleIn, handleOut, vertexType: 'asymmetric' };
}

/**
 * Round to nine decimals so a corpus is byte-stable across machines, and fold
 * `-0` onto `0` so JSON cannot carry a sign no reader means anything by.
 */
export function stableNumber(value: number): number {
  if (Object.is(value, -0)) return 0;
  return Math.round(value * 1e9) / 1e9;
}

function stablePoint(point: { x: number; y: number }): {
  x: number;
  y: number;
} {
  return { x: stableNumber(point.x), y: stableNumber(point.y) };
}

export function stableVertex(vertex: PathVertex): PathVertex {
  return {
    x: stableNumber(vertex.x),
    y: stableNumber(vertex.y),
    handleIn: vertex.handleIn === null ? null : stablePoint(vertex.handleIn),
    handleOut: vertex.handleOut === null ? null : stablePoint(vertex.handleOut),
    vertexType: vertex.vertexType,
  };
}

/** A closed contour in the form both corpora serialise. */
export interface ExpectedContour {
  closed: true;
  vertices: PathVertex[];
}

export function stableContour(contour: SubPath): ExpectedContour {
  return { closed: true, vertices: contour.vertices.map(stableVertex) };
}

export function expectClose(
  actual: number,
  expected: number,
  label: string,
): void {
  const tolerance = CORPUS_EPS_ABS + Math.abs(expected) * CORPUS_EPS_REL;
  expect(Math.abs(actual - expected), label).toBeLessThanOrEqual(tolerance);
}

export function expectVertexClose(
  actual: PathVertex,
  expected: PathVertex,
  label: string,
): void {
  expectClose(actual.x, expected.x, `${label}.x`);
  expectClose(actual.y, expected.y, `${label}.y`);
  expect(actual.vertexType, `${label}.vertexType`).toBe(expected.vertexType);
  for (const handle of ['handleIn', 'handleOut'] as const) {
    const want = expected[handle];
    if (want === null) {
      expect(actual[handle], `${label}.${handle}`).toBeNull();
      continue;
    }
    expect(actual[handle], `${label}.${handle}`).not.toBeNull();
    expectClose(actual[handle]!.x, want.x, `${label}.${handle}.x`);
    expectClose(actual[handle]!.y, want.y, `${label}.${handle}.y`);
  }
}

/**
 * Write the corpus when asked, and otherwise fail if the committed one is
 * missing or has drifted. The committed file — not the generator — is the
 * contract the Rust side reads, so a model change that is not carried across
 * has to be a deliberate regeneration rather than a silent one.
 */
export function writeOrDriftCheck(fixturePath: string, corpus: unknown): void {
  const json = JSON.stringify(corpus, null, 2);
  if (process.env.UPDATE_FIXTURES === '1') {
    mkdirSync(dirname(fixturePath), { recursive: true });
    writeFileSync(fixturePath, `${json}\n`);
    return;
  }
  expect(
    existsSync(fixturePath),
    `missing ${fixturePath}; regenerate with UPDATE_FIXTURES=1`,
  ).toBe(true);
  expect(readFileSync(fixturePath, 'utf8').trim()).toBe(json);
}
