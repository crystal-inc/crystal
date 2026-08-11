/**
 * installRenderCoreFontPush — the TS→wasm font channel. The load-bearing new
 * behavior: INTER faces push with `isFallback: true`, wiring render-core's
 * per-character fallback chain (style.rs appends every `is_fallback` alias to
 * each run's family list, so Skia falls back per glyph). Without the flag the
 * chain is EMPTY and a codepoint missing from the run's family renders tofu
 * on the live renderer — the exact gap the TS layout path already closed via
 * coverageSplit → resolveFallbackFont (Inter), so both pipelines now converge
 * on the same curated fallback.
 */
import { describe, it, expect, vi } from 'vitest';
import type { RegisteredFont } from '@repo/renderer';

const listeners: Array<(e: RegisteredFont) => void> = [];
const interFace = {
  family: 'Inter',
  weight: 400,
  italic: false,
  buffer: new ArrayBuffer(4),
} as unknown as RegisteredFont;
const robotoFace = {
  family: 'Roboto',
  weight: 400,
  italic: false,
  buffer: new ArrayBuffer(4),
} as unknown as RegisteredFont;

vi.mock('@repo/renderer', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    getAllRegistered: () => [interFace, robotoFace],
    onFontRegistered: (cb: (e: RegisteredFont) => void) => {
      listeners.push(cb);
      return () => {};
    },
  };
});

import { installRenderCoreFontPush } from '../../../src/features/editor/spike/installRenderCoreFontPush';

describe('installRenderCoreFontPush — fallback flag', () => {
  it('pushes Inter faces with isFallback so render-core builds its per-char fallback chain', () => {
    const calls: Array<{ id: number; faceId: number; opts: { isFallback?: boolean } }> = [];
    const core = {
      registerFont: (
        id: number,
        faceId: number,
        _bytes: Uint8Array,
        opts: { isFallback?: boolean },
      ) => {
        calls.push({ id, faceId, opts });
      },
    };
    const serializer = {
      resolveFontId: (family: string) => (family === 'Inter' ? 1 : 2),
      resolveFontFaceId: (family: string) => (family === 'Inter' ? 1 : 2),
    };

    installRenderCoreFontPush(core as never, serializer as never);

    const inter = calls.find((c) => c.id === 1)!;
    const roboto = calls.find((c) => c.id === 2)!;
    expect(inter, 'Inter face pushed').toBeDefined();
    expect(roboto, 'Roboto face pushed').toBeDefined();
    expect(inter.opts.isFallback, 'Inter is the curated per-char fallback').toBe(true);
    expect(roboto.opts.isFallback ?? false, 'a content family is NOT a fallback').toBe(false);
  });
});
