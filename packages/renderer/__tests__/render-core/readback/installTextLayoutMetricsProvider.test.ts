/**
 * The one install site for Scene Geometry's text authority (CRY-165, R10).
 *
 * Two things are being pinned, and both are about ownership rather than about
 * measurement: the provider is bound to the SERIALIZER's font-id space (so the
 * ids in a request are ids the receiving core assigned), and a host that cannot
 * measure synchronously leaves the seam CLEARED rather than installing
 * something that would answer late.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installTextLayoutMetricsProvider } from '../../../src/render-core/readback/installTextLayoutMetricsProvider';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';
import type { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import {
  getActiveTextLayoutMetricsProvider,
  setActiveTextLayoutMetricsProvider,
} from '../../../src/text-metrics/activeTextLayoutMetricsProvider';
import {
  TEXT_LAYOUT_METRICS_BYTES,
  TEXT_LAYOUT_METRICS_VERSION,
} from '../../../src/render-core/readback/TextLayoutMetricsChannel';

afterEach(() => {
  setActiveTextLayoutMetricsProvider(null);
});

/** One encoded metrics record: 129.25 × 121.5, echoing `revision`. */
function record(revision: number): Uint8Array {
  const bytes = new Uint8Array(TEXT_LAYOUT_METRICS_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, TEXT_LAYOUT_METRICS_VERSION, true);
  view.setUint32(4, revision, true);
  view.setFloat32(8, 129.25, true);
  view.setFloat32(12, 121.5, true);
  view.setUint32(16, 1, true);
  view.setFloat32(20, 121.5, true);
  view.setFloat32(24, 97.25, true);
  view.setUint32(28, 0, true);
  return bytes;
}

function serializerWithFontIds(
  resolveFontId: (family: string, weight: number, italic: boolean) => number,
): DeltaSerializerV2 {
  return { resolveFontId } as unknown as DeltaSerializerV2;
}

describe('installTextLayoutMetricsProvider', () => {
  it('binds the provider to the serializer’s own font-id space', () => {
    const resolveFontId = vi.fn(() => 17);
    installTextLayoutMetricsProvider(
      { textLayoutMetrics: () => record(3) } as unknown as RenderCoreHost,
      serializerWithFontIds(resolveFontId),
    );

    const provider = getActiveTextLayoutMetricsProvider();
    expect(provider?.internFont('Inter', 700, true)).toBe(17);
    expect(resolveFontId).toHaveBeenCalledWith('Inter', 700, true);
  });

  it('measures through the host transport and echoes the revision', () => {
    const transport = vi.fn(() => record(3));
    installTextLayoutMetricsProvider(
      { textLayoutMetrics: transport } as unknown as RenderCoreHost,
      serializerWithFontIds(() => 0),
    );

    const metrics = getActiveTextLayoutMetricsProvider()!.measureText({
      nodeId: 'n1',
      revision: 3,
      document: new Uint8Array([1, 2, 3]),
      autoResize: 'auto-both',
      boxWidth: 300,
      boxHeight: 80,
    });

    expect(metrics).toEqual({
      revision: 3,
      logicalSize: { width: 129.25, height: 121.5 },
      firstLine: { blockSize: 121.5, baselineFromTop: 97.25 },
      inkBounds: null,
    });
    expect(transport).toHaveBeenCalledWith(
      new Uint8Array([1, 2, 3]),
      300,
      80,
      3,
    );
  });

  it.each([
    ['no core at all', null],
    ['a host with no synchronous measurement', {} as RenderCoreHost],
  ])('clears the seam for %s', (_label, core) => {
    setActiveTextLayoutMetricsProvider({
      internFont: () => 0,
      measureText: () => {
        throw new Error('stale provider');
      },
    });

    installTextLayoutMetricsProvider(core, serializerWithFontIds(() => 0));

    // Cleared, not left behind: an old provider still answering would be
    // measuring against a font-id space nobody registered any more.
    expect(getActiveTextLayoutMetricsProvider()).toBeNull();
  });
});
