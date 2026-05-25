import { describe, it, expectTypeOf } from 'vitest';
import type {
  SdfFontMetrics,
  SdfGenRequest,
  SdfGenResponse,
  SdfGenError,
  SdfGlyphMetrics,
  HostToWorker,
  WorkerToHost,
} from '../../../../src/shapes/text/sdf/workerMessages';

describe('SDF worker message types', () => {
  it('SdfGenRequest carries the full generation contract', () => {
    expectTypeOf<SdfGenRequest>().toMatchTypeOf<{
      type: 'generate';
      requestId: number;
      fontBuffer: ArrayBuffer;
      glyphIds: readonly number[];
      axes: Readonly<Record<string, number>>;
      sdfSize: number;
      pxRange: number;
    }>();
  });

  it('SdfGlyphMetrics carries the BitmapFont-shaped per-glyph fields', () => {
    expectTypeOf<SdfGlyphMetrics>().toMatchTypeOf<{
      glyphId: number;
      width: number;
      height: number;
      xOffset: number;
      yOffset: number;
      xAdvance: number;
    }>();
  });

  it('SdfFontMetrics carries the BMFont-equivalent font-level metrics', () => {
    expectTypeOf<SdfFontMetrics>().toMatchTypeOf<{
      fontSize: number;
      lineHeight: number;
      baseLineOffset: number;
    }>();
  });

  it('SdfGenResponse carries batched output with Transferable buffer', () => {
    expectTypeOf<SdfGenResponse>().toMatchTypeOf<{
      type: 'generated';
      requestId: number;
      glyphIds: readonly number[];
      offsets: Uint32Array;
      sdfBitmaps: ArrayBuffer;
      metrics: readonly SdfGlyphMetrics[];
      fontMetrics: SdfFontMetrics;
    }>();
  });

  it('SdfGenResponse includes glyphPathsSvg parallel to glyphIds', () => {
    expectTypeOf<SdfGenResponse>().toHaveProperty('glyphPathsSvg').toEqualTypeOf<readonly string[]>();
  });

  it('SdfGenError carries the failure path with correlation id', () => {
    expectTypeOf<SdfGenError>().toMatchTypeOf<{
      type: 'error';
      requestId: number;
      message: string;
    }>();
  });

  it('HostToWorker is exactly SdfGenRequest', () => {
    expectTypeOf<HostToWorker>().toEqualTypeOf<SdfGenRequest>();
  });

  it('WorkerToHost discriminates response vs error by type tag', () => {
    expectTypeOf<WorkerToHost>().toEqualTypeOf<SdfGenResponse | SdfGenError>();
  });
});
