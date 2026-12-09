/**
 * installRenderCoreFontPush — the TS→wasm font channel. The load-bearing new
 * behavior: the registry's one curated fallback face keeps its
 * `isFallback: true` marker across the render-core channel. The push layer must
 * not duplicate fallback-family policy by checking a family name itself.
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
const fallbackFace = {
  family: 'Noto Sans Arabic',
  weight: 400,
  italic: false,
  buffer: new ArrayBuffer(4),
  isFallback: true,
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
    getAllRegistered: () => [interFace, fallbackFace, robotoFace],
    onFontRegistered: (cb: (e: RegisteredFont) => void) => {
      listeners.push(cb);
      return () => {};
    },
  };
});

import { installRenderCoreFontPush } from '../../../src/features/editor/spike/installRenderCoreFontPush';

describe('installRenderCoreFontPush — fallback flag', () => {
  it('forwards only the registry-marked fallback instead of re-deciding by family name', () => {
    const calls: Array<{
      id: number;
      faceId: number;
      opts: { isFallback?: boolean };
    }> = [];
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
      resolveFontId: (family: string) =>
        family === 'Inter' ? 1 : family === 'Noto Sans Arabic' ? 2 : 3,
      resolveFontFaceId: (family: string) =>
        family === 'Inter' ? 1 : family === 'Noto Sans Arabic' ? 2 : 3,
    };

    installRenderCoreFontPush(core as never, serializer as never);

    const inter = calls.find((c) => c.id === 1)!;
    const fallback = calls.find((c) => c.id === 2)!;
    const roboto = calls.find((c) => c.id === 3)!;
    expect(inter, 'Inter face pushed').toBeDefined();
    expect(fallback, 'fallback face pushed').toBeDefined();
    expect(roboto, 'Roboto face pushed').toBeDefined();
    expect(
      inter.opts.isFallback ?? false,
      'Inter is the authored default, not fallback',
    ).toBe(false);
    expect(fallback.opts.isFallback, 'registry marker is forwarded').toBe(true);
    expect(
      roboto.opts.isFallback ?? false,
      'a content family is NOT a fallback',
    ).toBe(false);
  });
});
