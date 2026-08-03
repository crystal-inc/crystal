import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * GUARD: the frame-commit wire is written in TS and read in Rust, and the two
 * sides agree only by convention — a silently renumbered tag would mis-apply
 * every frame (a chrome buffer decoded as a viewport, say), which no unit test on
 * either side alone can catch.
 *
 * This reads both sources as text and asserts the shared constants line up,
 * mirroring the existing text-comparison guards (`native_api_parity.rs`,
 * `wasm_exports_consistency.rs`) and the cross-package path
 * `wasmFingerprint.test.ts` already uses.
 */

const tsSource = readFileSync(
  resolve(process.cwd(), 'src/host/render-core/nativeFrameCodec.ts'),
  'utf8',
);
const rustSource = readFileSync(
  resolve(process.cwd(), '../../packages/render-core/src/native_api/frame_commit.rs'),
  'utf8',
);

/** `APPLY_DELTAS: 1,` → `{ APPLY_DELTAS: 1 }` from the TS `FRAME_RECORD` object. */
function tsTags(): Record<string, number> {
  const block = /const FRAME_RECORD = \{([\s\S]*?)\} as const;/.exec(tsSource);
  expect(block, 'the TS FRAME_RECORD map is still shaped as expected').not.toBeNull();
  const out: Record<string, number> = {};
  for (const [, name, value] of block![1]!.matchAll(/(\w+):\s*(\d+)/g)) {
    out[name!] = Number(value);
  }
  return out;
}

/** `pub(crate) const TAG_APPLY_DELTAS: u8 = 1;` → `{ APPLY_DELTAS: 1 }`. */
function rustTags(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [, name, value] of rustSource.matchAll(
    /const TAG_(\w+):\s*u8\s*=\s*(\d+);/g,
  )) {
    out[name!] = Number(value);
  }
  return out;
}

/** `MAGIC: -20,` → `{ MAGIC: -20 }` from the TS `FRAME_ERROR` object. */
function tsErrors(): Record<string, number> {
  const block = /const FRAME_ERROR = \{([\s\S]*?)\} as const;/.exec(tsSource);
  expect(block, 'the TS FRAME_ERROR map is still shaped as expected').not.toBeNull();
  const out: Record<string, number> = {};
  for (const [, name, value] of block![1]!.matchAll(/(\w+):\s*(-?\d+)/g)) {
    out[name!] = Number(value);
  }
  return out;
}

/** `FRAME_ERR_MAGIC: i32 = -20;` → `{ MAGIC: -20 }`. */
function rustErrors(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [, name, value] of rustSource.matchAll(
    /const FRAME_ERR_(\w+):\s*i32\s*=\s*(-?\d+);/g,
  )) {
    out[name!] = Number(value);
  }
  return out;
}

describe('frame-commit wire parity (TS encoder ↔ Rust decoder)', () => {
  it('agrees on every record tag', () => {
    const ts = tsTags();
    const rust = rustTags();

    // Sanity: a broken regex would make this vacuously pass.
    expect(Object.keys(ts).length, 'parsed TS tags').toBeGreaterThan(5);
    expect(ts).toEqual(rust);
  });

  it('agrees on the magic and version', () => {
    const tsMagic = /const FRAME_MAGIC = (0x[0-9a-f]+)/.exec(tsSource)?.[1];
    const rustMagic = /const FRAME_MAGIC: u32 = (0x[0-9a-f_]+)/.exec(rustSource)?.[1];
    expect(tsMagic, 'TS magic').toBeDefined();
    expect(rustMagic, 'Rust magic').toBeDefined();
    expect(Number(tsMagic)).toBe(Number(rustMagic!.replaceAll('_', '')));

    const tsVersion = /const FRAME_VERSION = (\d+)/.exec(tsSource)?.[1];
    const rustVersion = /const FRAME_VERSION: u16 = (\d+)/.exec(rustSource)?.[1];
    expect(tsVersion, 'TS version').toBeDefined();
    expect(Number(tsVersion)).toBe(Number(rustVersion));
  });

  it('agrees on the header and record-tag sizes', () => {
    const tsHeader = /const FRAME_HEADER_SIZE = (\d+)/.exec(tsSource)?.[1];
    const rustHeader = /const FRAME_HEADER_SIZE: usize = (\d+)/.exec(rustSource)?.[1];
    expect(Number(tsHeader)).toBe(Number(rustHeader));

    const tsRecord = /const FRAME_RECORD_TAG_SIZE = (\d+)/.exec(tsSource)?.[1];
    const rustRecord = /const FRAME_RECORD_TAG_SIZE: usize = (\d+)/.exec(rustSource)?.[1];
    expect(Number(tsRecord)).toBe(Number(rustRecord));
  });

  it('agrees on every frame-level error status', () => {
    const ts = tsErrors();
    const rust = rustErrors();

    expect(Object.keys(ts).length, 'parsed TS errors').toBeGreaterThan(3);
    expect(ts).toEqual(rust);
  });
});
