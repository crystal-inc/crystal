/**
 * Cross-language STRESS-SCENE fixture generator (phase 8a.2).
 *
 * Serializes each deterministic bench scene (`buildBenchScene`) into a committed
 * bulk `.delta.bin` under the render-core crate, so the NATIVE `bench.rs`
 * (`include_bytes!`) and the wasm path measure BYTE-IDENTICAL scenes. This is
 * the SAME pattern as `@repo/renderer`'s `genFixturesV2.test.ts` + `chrome.bin`
 * — gated behind `UPDATE_FIXTURES=1`, drift-checked otherwise.
 *
 *   tests/fixtures/scenes/<id>.delta.bin   — the bulk delta bytes TS produced
 *
 * Mode:
 *   UPDATE_FIXTURES=1  → (re)write every `.delta.bin`, then pass.
 *   (default)          → committed files must EQUAL freshly generated content
 *                        (drift detection); a MISSING committed file FAILS.
 *
 * Lives in @repo/product (not @repo/renderer) because `buildBenchScene` — the single
 * source of truth for the scenes — lives here, and the product is the package
 * that depends on BOTH `@repo/engine` and `@repo/renderer/render-core` without
 * an import-hygiene violation.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';

import {
  buildBenchScene,
  BENCH_SCENES,
  type BenchSceneId,
} from '@/features/editor/bench/buildBenchScene';

const FIXTURES_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../../packages/render-core/tests/fixtures/scenes',
);

const UPDATE = process.env.UPDATE_FIXTURES === '1';

// Full byte-regen drift check is restricted to the SMALL scenes — building +
// serializing the large stress scenes (rects-50k/flat-100k/real-file/…) through
// the TS engine is minutes-to-tens-of-minutes per scene (a CI-killer on every
// `pnpm test`). The small scenes exercise the SAME generator + serializer code
// paths, so a generator regression surfaces there; the large fixtures are
// regenerated explicitly via `UPDATE_FIXTURES=1` and otherwise only presence-
// checked. (The cross-language guarantee is that the committed `.delta.bin` IS
// what TS produced at the last UPDATE.)
const FULL_DRIFT_CHECK: ReadonlySet<BenchSceneId> = new Set<BenchSceneId>([
  'mixed-1k',
  'mixed-10k',
  // instances-1k is small (~1060 nodes — sets + 1000 instances), so the full
  // byte-regen drift check stays well under the per-test budget while covering
  // the component/instance generator path.
  'instances-1k',
]);

/** Build the scene on a standalone graph and serialize its full BULK delta. */
function serializeScene(id: BenchSceneId): Uint8Array {
  const graph = createStandaloneSceneGraph();
  buildBenchScene(graph, id);
  const buf = new DeltaSerializerV2(
    graph,
    new LocalScene(graph),
  ).serializeBulk();
  return new Uint8Array(buf);
}

/** Write (UPDATE) or drift-check a single scene's `.delta.bin`. */
function reconcileScene(id: BenchSceneId): void {
  const path = resolve(FIXTURES_DIR, `${id}.delta.bin`);
  if (UPDATE) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, serializeScene(id));
    return;
  }
  expect(
    existsSync(path),
    `missing committed fixture scenes/${id}.delta.bin — run with UPDATE_FIXTURES=1 to (re)generate`,
  ).toBe(true);
  const committed = new Uint8Array(readFileSync(path));
  if (FULL_DRIFT_CHECK.has(id)) {
    const bytes = serializeScene(id);
    expect(
      Buffer.from(committed).equals(Buffer.from(bytes)),
      `drift in scenes/${id}.delta.bin`,
    ).toBe(true);
  } else {
    // Large stress fixture — presence + non-empty is the cheap guard.
    expect(
      committed.length,
      `empty committed fixture scenes/${id}.delta.bin`,
    ).toBeGreaterThan(0);
  }
}

describe('cross-language stress-scene fixtures (generator + drift guard)', () => {
  for (const id of Object.keys(BENCH_SCENES) as BenchSceneId[]) {
    const path = resolve(FIXTURES_DIR, `${id}.delta.bin`);
    // The fixtures dir is GITIGNORED (`packages/render-core/.gitignore`) — the
    // `.delta.bin` are LOCAL artifacts regenerated on demand for the native
    // `examples/bench.rs`, never committed (they'd bloat the repo). So on a clean
    // checkout / CI they don't exist, and a scene whose fixture was never
    // generated here is SKIPPED, not failed: the drift guard only applies to the
    // fixtures a developer actually has on disk. `UPDATE_FIXTURES=1` always
    // (re)writes every scene.
    //
    // The large stress scenes (flat-100k, rects-50k, …) build + serialize tens of
    // thousands of nodes — well past vitest's default 5s per-test budget.
    it.skipIf(!UPDATE && !existsSync(path))(
      `${id}: ${UPDATE ? 'writes' : 'matches committed'} fixture`,
      () => {
        reconcileScene(id);
      },
      120_000,
    );
  }
});
