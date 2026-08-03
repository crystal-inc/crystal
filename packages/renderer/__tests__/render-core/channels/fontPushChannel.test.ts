import { beforeEach, describe, expect, it, vi } from 'vitest';

const registry = vi.hoisted(() => ({
  listener: null as null | ((entry: {
    family: string;
    weight: number;
    italic: boolean;
    buffer: ArrayBuffer;
    subsetTag?: string;
  }) => void),
  entries: [] as Array<{
    family: string;
    weight: number;
    italic: boolean;
    buffer: ArrayBuffer;
    subsetTag?: string;
  }>,
}));

vi.mock('../../../src/shapes/text/harfbuzzjs/fontRegistry', () => ({
  getAllRegistered: () => registry.entries,
  onFontRegistered: (listener: typeof registry.listener) => {
    registry.listener = listener;
    return () => {
      registry.listener = null;
    };
  },
}));

import {
  createFontPushChannel,
  type FontPushChannelDeps,
} from '../../../src/render-core/channels/fontPushChannel';

describe('fontPushChannel', () => {
  beforeEach(() => {
    registry.listener = null;
    registry.entries = [];
  });

  it('repaints after a late font registration replaces rendered fallback glyphs', () => {
    const registerFont = vi.fn();
    const markDirty = vi.fn();
    const channel = createFontPushChannel({
      getCore: () => ({ registerFont }),
      getSerializer: () => ({
        resolveFontId: () => 7,
        resolveFontFaceId: () => 7,
      }),
      markDirty,
    } as unknown as FontPushChannelDeps);
    const dispose = channel.install();

    registry.listener?.({
      family: 'Lobster',
      weight: 400,
      italic: false,
      buffer: new Uint8Array([1, 2, 3]).buffer,
    });

    expect(registerFont).toHaveBeenCalledOnce();
    expect(registerFont).toHaveBeenCalledWith(
      7,
      7,
      new Uint8Array([1, 2, 3]),
      { weight: 400, italic: false },
    );
    expect(markDirty).toHaveBeenCalledOnce();
    dispose();
  });

  it('keeps physical subset faces distinct inside one logical family', () => {
    const registerFont = vi.fn();
    const resolveFontFaceId = vi.fn(
      (_family: string, _weight: number, _italic: boolean, subsetTag?: string) =>
        subsetTag === undefined ? 7 : 0x8000_0000,
    );
    const channel = createFontPushChannel({
      getCore: () => ({ registerFont }),
      getSerializer: () => ({
        resolveFontId: () => 7,
        resolveFontFaceId,
      }),
      markDirty: vi.fn(),
    } as unknown as FontPushChannelDeps);

    registry.entries = [
      {
        family: 'Lobster',
        weight: 400,
        italic: false,
        buffer: new Uint8Array([1]).buffer,
      },
      {
        family: 'Lobster',
        weight: 400,
        italic: false,
        subsetTag: 'cyrillic',
        buffer: new Uint8Array([2]).buffer,
      },
    ];

    channel.pushAll();

    expect(resolveFontFaceId).toHaveBeenNthCalledWith(
      1,
      'Lobster',
      400,
      false,
      undefined,
    );
    expect(resolveFontFaceId).toHaveBeenNthCalledWith(
      2,
      'Lobster',
      400,
      false,
      'cyrillic',
    );
    expect(registerFont).toHaveBeenNthCalledWith(
      1,
      7,
      7,
      new Uint8Array([1]),
      { weight: 400, italic: false },
    );
    expect(registerFont).toHaveBeenNthCalledWith(
      2,
      7,
      0x8000_0000,
      new Uint8Array([2]),
      { weight: 400, italic: false },
    );
  });
});
