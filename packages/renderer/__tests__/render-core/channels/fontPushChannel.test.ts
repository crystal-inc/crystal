import { beforeEach, describe, expect, it, vi } from 'vitest';

const registry = vi.hoisted(() => ({
  listener: null as
    | null
    | ((entry: {
        family: string;
        weight: number;
        italic: boolean;
        buffer: ArrayBuffer;
        subsetTag?: string;
        isFallback?: boolean;
      }) => void),
  entries: [] as Array<{
    family: string;
    weight: number;
    italic: boolean;
    buffer: ArrayBuffer;
    subsetTag?: string;
    isFallback?: boolean;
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

import { createNode, textSchema } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import {
  createFontPushChannel,
  type FontPushChannelDeps,
} from '../../../src/render-core/channels/fontPushChannel';
import {
  clearTextIntrinsicMetricsCache,
  measureTextIntrinsic,
  textBoxFromMetrics,
} from '../../../src/systems/sceneGeometry/textIntrinsicSize';
import type {
  TextLayoutMetricsProvider,
  TextLayoutMetricsRequest,
} from '../../../src/text-metrics/types';

describe('fontPushChannel', () => {
  beforeEach(() => {
    registry.listener = null;
    registry.entries = [];
  });

  it('repaints after a late font registration replaces rendered fallback glyphs', () => {
    const registerFont = vi.fn();
    const fontReady = vi.fn();
    const channel = createFontPushChannel({
      getCore: () => ({ registerFont }),
      getSerializer: () => ({
        resolveFontId: () => 7,
        resolveFontFaceId: () => 7,
      }),
      fontReady,
    } as unknown as FontPushChannelDeps);
    const dispose = channel.install();

    registry.listener?.({
      family: 'Lobster',
      weight: 400,
      italic: false,
      buffer: new Uint8Array([1, 2, 3]).buffer,
    });

    expect(registerFont).toHaveBeenCalledOnce();
    expect(registerFont).toHaveBeenCalledWith(7, 7, new Uint8Array([1, 2, 3]), {
      weight: 400,
      italic: false,
    });
    expect(fontReady).toHaveBeenCalledOnce();
    dispose();
  });

  it('uses physical subset IDs and preserves fallback metadata on each registered face', () => {
    const registerFont = vi.fn();
    const core = { registerFont };
    const registeredBeforeWake: number[] = [];
    const resolveFontFaceId = vi.fn(
      (
        _family: string,
        _weight: number,
        _italic: boolean,
        subsetTag?: string,
      ) => (subsetTag === undefined ? 7 : 0x8000_0000),
    );
    const channel = createFontPushChannel({
      getCore: () => core,
      getSerializer: () => ({
        resolveFontId: () => 7,
        resolveFontFaceId,
      }),
      onFontPushed: () => {
        registeredBeforeWake.push(registerFont.mock.calls.length);
      },
    } as unknown as FontPushChannelDeps);
    registry.entries = [
      {
        family: 'Inter',
        weight: 700,
        italic: true,
        buffer: new Uint8Array([3]).buffer,
        isFallback: true,
      },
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

    expect(resolveFontFaceId.mock.calls).toEqual([
      ['Inter', 700, true, undefined],
      ['Lobster', 400, false, undefined],
      ['Lobster', 400, false, 'cyrillic'],
    ]);
    expect(registerFont.mock.calls).toEqual([
      [
        7,
        7,
        new Uint8Array([3]),
        { weight: 700, italic: true, isFallback: true },
      ],
      [7, 7, new Uint8Array([1]), { weight: 400, italic: false }],
      [7, 0x8000_0000, new Uint8Array([2]), { weight: 400, italic: false }],
    ]);
    expect(registeredBeforeWake).toEqual([1, 2, 3]);
  });

  it('notifies once per face pushed on a cold host, through late arrival, and on restore', () => {
    const registerFont = vi.fn();
    const core = { registerFont };
    const registeredBeforeWake: number[] = [];
    const onFontPushed = vi.fn(() =>
      registeredBeforeWake.push(registerFont.mock.calls.length),
    );
    const resolveId = (family: string) => (family === 'Inter' ? 1 : 2);
    const channel = createFontPushChannel({
      getCore: () => core,
      getSerializer: () => ({
        resolveFontId: resolveId,
        resolveFontFaceId: resolveId,
      }),
      onFontPushed,
    } as unknown as FontPushChannelDeps);
    const inter = {
      family: 'Inter',
      weight: 400,
      italic: false,
      buffer: new Uint8Array([1]).buffer,
    };
    registry.entries = [inter];
    let detach = channel.install();
    try {
      expect(registerFont).toHaveBeenCalledTimes(1);
      expect(onFontPushed).toHaveBeenCalledTimes(1);
      detach();
      detach = channel.install();
      expect(registerFont).toHaveBeenCalledTimes(1);
      expect(onFontPushed).toHaveBeenCalledTimes(1);

      const lobster = {
        family: 'Lobster',
        weight: 400,
        italic: false,
        buffer: new Uint8Array([2]).buffer,
      };
      registry.entries.push(lobster);
      expect(registry.listener).not.toBeNull();
      registry.listener?.(lobster);
      expect(registerFont).toHaveBeenCalledTimes(2);
      expect(onFontPushed).toHaveBeenCalledTimes(2);
      expect(registerFont).toHaveBeenLastCalledWith(2, 2, new Uint8Array([2]), {
        weight: 400,
        italic: false,
      });

      detach();
      detach = channel.install();
      expect(registerFont).toHaveBeenCalledTimes(2);
      expect(onFontPushed).toHaveBeenCalledTimes(2);
      channel.pushAll();
      expect(registerFont.mock.calls.slice(2)).toEqual([
        [1, 1, new Uint8Array([1]), { weight: 400, italic: false }],
        [2, 2, new Uint8Array([2]), { weight: 400, italic: false }],
      ]);
      expect(onFontPushed).toHaveBeenCalledTimes(4);

      registry.entries = [
        { ...inter, buffer: new Uint8Array([3]).buffer },
        lobster,
      ];
      detach();
      detach = channel.install();
      expect(registerFont).toHaveBeenCalledTimes(5);
      expect(onFontPushed).toHaveBeenCalledTimes(5);
      expect(registerFont).toHaveBeenLastCalledWith(1, 1, new Uint8Array([3]), {
        weight: 400,
        italic: false,
      });
      expect(registeredBeforeWake).toEqual([1, 2, 3, 4, 5]);
    } finally {
      detach();
    }
  });

  it('is safe to omit onFontPushed — existing deps literals with nothing to invalidate need not supply it', () => {
    const registerFont = vi.fn();
    const channel = createFontPushChannel({
      getCore: () => ({ registerFont }),
      getSerializer: () => ({
        resolveFontId: () => 1,
        resolveFontFaceId: () => 1,
      }),
      markDirty: vi.fn(),
    } as unknown as FontPushChannelDeps);

    registry.entries = [
      {
        family: 'Inter',
        weight: 400,
        italic: false,
        buffer: new Uint8Array([1]).buffer,
      },
    ];
    expect(() => channel.pushAll()).not.toThrow();
    expect(registerFont).toHaveBeenCalledOnce();
  });
});

describe('fontPushChannel — invalidates the text-intrinsic-size cache on font arrival', () => {
  /**
   * The exact production bug: `loadDocumentFonts` is fire-and-forget, so the
   * FIRST geometry projection measures against render-core's fallback face
   * and caches that answer. `constraintWidth` is `Infinity` for auto-* modes,
   * so nothing about the box itself ever forces a re-measurement — only a
   * text edit would. The font then arrives on this channel;
   * without `onFontPushed` wired to clear the cache, the box would stay wrong
   * forever even though paint has already corrected itself.
   */
  function textNode() {
    const graph = createStandaloneSceneGraph();
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 300, height: 80, rotation: 0 },
    });
    graph.addNode(node);
    graph.updateComponent(node.id, 'text', { autoResize: 'auto-both' });
    const fragment = node.components.text!.doc;
    const doc = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, [textSchema.text('Hello')]),
    ]);
    prosemirrorJSONToYXmlFragment(textSchema, doc.toJSON(), fragment);
    return { graph, node };
  }

  it('re-measures after a font push, instead of serving the fallback-face answer forever', () => {
    const { node } = textNode();
    const box = { width: 300, height: 80 };

    // Stands in for render-core: measures against a NARROW fallback face
    // until the real (wider) one has been pushed — same shape as the real
    // provider, whose answer genuinely changes once render-core's font table
    // gains the face.
    let fontIsResident = false;
    const measureText = vi.fn((request: TextLayoutMetricsRequest) => ({
      revision: request.revision,
      logicalSize: fontIsResident
        ? { width: 400, height: 24 }
        : { width: 200, height: 24 },
      firstLine: { blockSize: 24, baselineFromTop: 19 },
    }));
    const provider: TextLayoutMetricsProvider = {
      internFont: () => 0,
      measureText,
    };
    clearTextIntrinsicMetricsCache(provider);

    const before = measureTextIntrinsic(
      provider,
      node.id,
      node.components.text!,
      box,
    );
    expect(measureText).toHaveBeenCalledTimes(1);
    const boxBefore = textBoxFromMetrics('auto-both', before, box);
    expect(boxBefore.width).toBe(200);

    // Re-measuring immediately, with nothing having changed, must hit the
    // cache — this is what makes the LATER re-measurement meaningful rather
    // than a channel that simply never caches.
    const stillCached = measureTextIntrinsic(
      provider,
      node.id,
      node.components.text!,
      box,
    );
    expect(stillCached).toBe(before);
    expect(measureText).toHaveBeenCalledTimes(1);

    const channel = createFontPushChannel({
      getCore: () => ({ registerFont: vi.fn() }),
      getSerializer: () => ({
        resolveFontId: () => 7,
        resolveFontFaceId: () => 7,
      }),
      markDirty: vi.fn(),
      onFontPushed: () => clearTextIntrinsicMetricsCache(provider),
    } as unknown as FontPushChannelDeps);
    const dispose = channel.install();

    // The font finishes loading — render-core's font table now has the real
    // face, and this is the channel's own signal that it does.
    fontIsResident = true;
    registry.listener?.({
      family: 'Custom Family',
      weight: 400,
      italic: false,
      buffer: new Uint8Array([1, 2, 3]).buffer,
    });
    dispose();

    const after = measureTextIntrinsic(
      provider,
      node.id,
      node.components.text!,
      box,
    );
    expect(measureText).toHaveBeenCalledTimes(2);
    const boxAfter = textBoxFromMetrics('auto-both', after, box);
    expect(boxAfter.width).toBe(400);
    expect(boxAfter.width).not.toBe(boxBefore.width);
  });
});
