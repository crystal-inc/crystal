/**
 * Cross-language fixture GENERATOR + drift guard.
 *
 * Builds a handful of scenes on a standalone SceneGraph, serializes them with
 * the TS `DeltaSerializer`, and emits committed fixture pairs under the
 * render-core crate:
 *
 *   tests/fixtures/<name>.bin            — the delta bytes the TS writer produced
 *   tests/fixtures/<name>.expected.json  — the canonical pool dump (post-apply)
 *
 * The `.expected.json` is computed by DECODING the very bytes TS just wrote
 * (the `_deltaDecode` mirror of the Rust reader), so it is a genuine post-apply
 * pool dump in the canonical schema — NOT a re-statement of the input graph.
 *
 * The Rust `fixtures_roundtrip` integration test then reads the `.bin`(s),
 * applies them with the REAL Rust `apply_delta`, dumps with `dump_json`, and
 * asserts equality against the committed `.expected.json`. That is the hard
 * cross-language proof.
 *
 * Mode:
 *   UPDATE_FIXTURES=1  → (re)write every fixture file, then pass. Run this to
 *                        bless a serializer change.
 *   (default)          → read the committed files and assert they EQUAL freshly
 *                        generated content. A serializer change that isn't
 *                        re-blessed fails here (drift detection).
 */

import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';

import { DeltaSerializer } from '../../src/render-core/DeltaSerializer';
import { dumpBuffersJson } from './_deltaDecode';

const FIXTURES_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../render-core/tests/fixtures',
);

const UPDATE = process.env.UPDATE_FIXTURES === '1';

/** One generated fixture: an ordered list of `.bin` files + the expected dump. */
interface Fixture {
  /** Ordered (filename, bytes) pairs — applied left-to-right by the Rust test. */
  bins: { file: string; buf: ArrayBuffer }[];
  /** Canonical pool dump after applying every bin in order. */
  expectedJson: string;
}

function bufToBytes(buf: ArrayBuffer): Uint8Array {
  return new Uint8Array(buf);
}

/** Fail loudly on a missing committed fixture (outside UPDATE_FIXTURES=1) — a
 * deleted file must not silently regenerate-and-pass. */
function assertCommitted(path: string, file: string): void {
  expect(
    existsSync(path),
    `missing committed fixture ${file} — run with UPDATE_FIXTURES=1 to (re)generate`,
  ).toBe(true);
}

/** Write (UPDATE) or drift-check a single fixture file's bytes. */
function reconcileBinary(file: string, bytes: Uint8Array): void {
  const path = resolve(FIXTURES_DIR, file);
  if (UPDATE) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    return;
  }
  assertCommitted(path, file);
  const committed = new Uint8Array(readFileSync(path));
  expect(Buffer.from(committed).equals(Buffer.from(bytes)), `drift in ${file}`).toBe(true);
}

/** Write (UPDATE) or drift-check a single fixture's expected JSON. */
function reconcileJson(file: string, json: string): void {
  const path = resolve(FIXTURES_DIR, file);
  if (UPDATE) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${json}\n`);
    return;
  }
  assertCommitted(path, file);
  const committed = readFileSync(path, 'utf8').trim();
  expect(committed, `drift in ${file}`).toBe(json);
}

function reconcileFixture(name: string, fixture: Fixture): void {
  for (const { file, buf } of fixture.bins) {
    reconcileBinary(file, bufToBytes(buf));
  }
  reconcileJson(`${name}.expected.json`, fixture.expectedJson);
}

// ---------------------------------------------------------------------------
// Scene builders → fixtures
// ---------------------------------------------------------------------------

/**
 * `empty-after-bulk` — a bulk delta of an EMPTY graph. Exercises the
 * header-only path: count 0, BULK flag set, no records. The Rust pool stays
 * empty → dump is `[]`.
 */
function buildEmptyAfterBulk(): Fixture {
  const g = createStandaloneSceneGraph();
  const buf = new DeltaSerializer(g).serializeBulk();
  return {
    bins: [{ file: 'empty-after-bulk.bin', buf }],
    expectedJson: dumpBuffersJson([buf]),
  };
}

/**
 * `hierarchy-3-levels` — frame → frame → rect, three levels deep, plus a
 * sibling rect with a solid fill and a corner radius. Mixed transforms exercise
 * the f32-bit float path across x/y/w/h/rotation/opacity.
 */
function buildHierarchy3Levels(): Fixture {
  const g = createStandaloneSceneGraph();

  const outer = createNode('frame', {
    transform: { x: 10, y: 20, width: 400, height: 300, rotation: 0 },
    appearance: { visible: true, opacity: 1 },
    children: { clipContent: true },
  });
  g.addNode(outer, null);

  const inner = createNode('frame', {
    transform: { x: 15.5, y: 25.25, width: 200, height: 150, rotation: 12.5 },
    appearance: { visible: true, opacity: 0.8 },
    children: { clipContent: false },
  });
  g.addNode(inner, outer.id);

  const leaf = createNode('rect', {
    transform: { x: 5, y: 7.75, width: 60, height: 40, rotation: 0 },
    appearance: { visible: true, opacity: 1 },
    cornerRadius: { cornerRadius: [1, 2, 3, 4] },
  });
  g.addNode(leaf, inner.id);

  const sibling = createNode('rect', {
    transform: { x: 100.125, y: 200.5, width: 80, height: 80, rotation: 45 },
    appearance: { visible: true, opacity: 0.5 },
    fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 }, { opacity: 1 })] },
    cornerRadius: { cornerRadius: 7 },
  });
  g.addNode(sibling, outer.id);

  const buf = new DeltaSerializer(g).serializeBulk();
  return {
    bins: [{ file: 'hierarchy-3-levels.bin', buf }],
    expectedJson: dumpBuffersJson([buf]),
  };
}

/**
 * `incremental-after-edit` — bulk a small scene, then an INCREMENTAL buffer
 * after an update (move a rect) AND a remove (delete a rect). Emitted as two
 * `.bin` files; the expected dump is the pool state after applying BOTH in
 * order. The Rust test applies `.bulk.bin` then `.delta.bin`.
 */
function buildIncrementalAfterEdit(): Fixture {
  const g = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 300, height: 300 },
    children: { clipContent: true },
  });
  g.addNode(frame, null);
  const keep = createNode('rect', {
    transform: { x: 10, y: 10, width: 50, height: 50 },
    fills: { fills: [solidFill({ r: 0, g: 1, b: 0, a: 1 }, { opacity: 1 })] },
  });
  g.addNode(keep, frame.id);
  const doomed = createNode('rect', {
    transform: { x: 80, y: 80, width: 30, height: 30 },
  });
  g.addNode(doomed, frame.id);

  const serializer = new DeltaSerializer(g);
  const bulk = serializer.serializeBulk();

  // Edit: move `keep`, remove `doomed`.
  g.updateComponent(keep.id, 'transform', { x: 123.5, y: 250.25 });
  g.removeNode(doomed.id);
  const delta = serializer.serializeIncremental();

  return {
    bins: [
      { file: 'incremental-after-edit.bulk.bin', buf: bulk },
      { file: 'incremental-after-edit.delta.bin', buf: delta },
    ],
    expectedJson: dumpBuffersJson([bulk, delta]),
  };
}

describe('cross-language delta fixtures (generator + drift guard)', () => {
  const fixtures: Record<string, () => Fixture> = {
    'empty-after-bulk': buildEmptyAfterBulk,
    'hierarchy-3-levels': buildHierarchy3Levels,
    'incremental-after-edit': buildIncrementalAfterEdit,
  };

  for (const [name, build] of Object.entries(fixtures)) {
    it(`${name}: ${UPDATE ? 'writes' : 'matches committed'} fixture`, () => {
      reconcileFixture(name, build());
    });
  }
});
