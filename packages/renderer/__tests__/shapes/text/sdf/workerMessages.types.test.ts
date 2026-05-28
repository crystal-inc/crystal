import { describe, it, expectTypeOf } from 'vitest';
import type {
  SdfFontMetrics,
  SdfGenRequest,
  SdfInitWasmRequest,
  SdfGenResponse,
  SdfGenError,
  SdfGlyphMetrics,
  SdfWorkerReady,
  SdfInitWasmAck,
  HostToWorker,
  WorkerToHost,
} from '../../../../src/shapes/text/sdf/workerMessages';

describe('SDF worker message types', () => {
  it('SdfGenRequest carries the full generation contract', () => {
    expectTypeOf<SdfGenRequest>().toMatchTypeOf<{
      type: 'generate';
      requestId: number;
      fontKey: string;
      fontBuffer: ArrayBuffer;
      glyphIds: readonly number[];
      codepoints: readonly number[];
      axes: Readonly<Record<string, number>>;
      sdfSize: number;
      pxRange: number;
    }>();
  });

  it('SdfInitWasmRequest carries the one-shot WASM bytes', () => {
    expectTypeOf<SdfInitWasmRequest>().toMatchTypeOf<{
      type: 'init-wasm';
      bytes: ArrayBuffer;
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

  it('HostToWorker discriminates generate vs init-wasm by type tag', () => {
    expectTypeOf<HostToWorker>().toEqualTypeOf<SdfGenRequest | SdfInitWasmRequest>();
  });

  it('WorkerToHost discriminates response / error / handshake by type tag', () => {
    expectTypeOf<WorkerToHost>().toEqualTypeOf<
      SdfGenResponse | SdfGenError | SdfWorkerReady | SdfInitWasmAck
    >();
  });

  it('SdfWorkerReady is a tag-only handshake message', () => {
    expectTypeOf<SdfWorkerReady>().toEqualTypeOf<{ type: 'worker-ready' }>();
  });

  it('SdfInitWasmAck is a tag-only handshake message', () => {
    expectTypeOf<SdfInitWasmAck>().toEqualTypeOf<{ type: 'init-wasm-ack' }>();
  });
});
