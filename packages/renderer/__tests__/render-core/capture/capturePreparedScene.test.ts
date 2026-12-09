import { describe, expect, it, vi } from 'vitest';
import {
  degradation,
  exportOk,
  exportError,
  omittedOutcome,
  type ExportResult,
} from '@repo/engine/export';
import type { ExportChannel } from '../../../src/render-core/readback/ExportChannel';
import type { SceneRasterizerViewportV1 } from '../../../src/render-core/SceneRasterizer';
import type { DetachedPngComposer } from '../../../src/render-core/browserCandidateRuntime/detachedPngComposer';
import { capturePreparedScene } from '../../../src/render-core/capture';

const viewport: SceneRasterizerViewportV1 = {
  width: 50,
  height: 100,
  scale: 0.5,
  contentsOnly: false,
  background: { kind: 'transparent' },
  maxOutputBytes: 1024,
};
function fixture() {
  const bytes = new Uint8Array([1, 2, 3]);
  const geometry = Object.freeze({
    deviceLeft: -11,
    deviceTop: 25,
    deviceWidth: 25,
    deviceHeight: 50,
  });
  const result: ExportResult = exportOk(bytes, { outcomes: [] }, geometry);
  const exportSelection = vi.fn<ExportChannel['exportSelection']>(
    async () => result,
  );
  const compose = vi.fn<DetachedPngComposer['compose']>(async () => ({
    pngBytes: bytes,
    width: 25,
    height: 50,
    diagnostics: [],
  }));
  const controller = new AbortController();
  const input = {
    kind: 'selection' as const,
    channel: { exportSelection },
    composer: { compose },
    rootIds: ['hero', 'footer'],
    viewport,
    signal: controller.signal,
    remainingMs: 500,
  };
  return { input, bytes, geometry, exportSelection, compose, controller };
}

describe('prepared scene capture', () => {
  it('captures overlapping roots in one export and returns actual image metadata', async () => {
    const f = fixture();
    const result = await capturePreparedScene(f.input);
    expect(f.exportSelection).toHaveBeenCalledExactlyOnceWith(
      ['hero', 'footer'],
      expect.objectContaining({
        format: 'png',
        scale: 0.5,
        contentsOnly: false,
        limits: { maxBytes: 1024, maxPixels: 64_000_000, maxMs: 500 },
      }),
    );
    expect(result).toEqual({
      bytes: f.bytes,
      mimeType: 'image/png',
      width: 25,
      height: 50,
      diagnostics: [],
    });
  });

  it('normalizes a borrowed world origin without mutating export-owned geometry', async () => {
    const f = fixture();
    await capturePreparedScene({
      ...f.input,
      origin: { deviceLeft: -11, deviceTop: 25 },
    });
    expect(f.compose.mock.calls[0]![0].roots[0]!.geometry).toEqual({
      deviceLeft: 0,
      deviceTop: 0,
      deviceWidth: 25,
      deviceHeight: 50,
    });
    expect(f.geometry).toEqual({
      deviceLeft: -11,
      deviceTop: 25,
      deviceWidth: 25,
      deviceHeight: 50,
    });
  });

  it('does not compose a cancelled export', async () => {
    const f = fixture();
    f.exportSelection.mockImplementation(async () => {
      f.controller.abort();
      return exportOk(f.bytes, { outcomes: [] }, f.geometry);
    });
    await expect(capturePreparedScene(f.input)).rejects.toThrow();
    expect(f.compose).not.toHaveBeenCalled();
  });

  it('does not start export when already cancelled', async () => {
    const f = fixture();
    f.controller.abort();
    await expect(capturePreparedScene(f.input)).rejects.toThrow();
    expect(f.exportSelection).not.toHaveBeenCalled();
  });

  it('rejects missing final geometry instead of guessing from the requested box', async () => {
    const f = fixture();
    f.exportSelection.mockResolvedValue(exportOk(f.bytes, { outcomes: [] }));
    await expect(capturePreparedScene(f.input)).rejects.toThrow('geometry');
    expect(f.compose).not.toHaveBeenCalled();
  });
});

describe('prepared region capture', () => {
  function regionFixture() {
    const bytes = new Uint8Array([255, 216, 255]);
    const exportRegion = vi.fn<ExportChannel['exportRegion']>(async () =>
      exportOk(bytes, { outcomes: [] }),
    );
    const controller = new AbortController();
    const options = {
      viewport: { x: -10, y: 20, scale: 0.5 },
      width: 960,
      height: 600,
      dpr: 1,
      background: 0xeeeeee,
    };
    return { bytes, exportRegion, controller, options };
  }

  it('preserves the existing JPEG region camera, background and output extent', async () => {
    const f = regionFixture();
    const output = await capturePreparedScene({
      kind: 'region',
      channel: f,
      options: f.options,
      signal: f.controller.signal,
    });
    expect(f.exportRegion).toHaveBeenCalledExactlyOnceWith({
      ...f.options,
      signal: f.controller.signal,
    });
    expect(output).toEqual({
      bytes: f.bytes,
      mimeType: 'image/jpeg',
      width: 960,
      height: 600,
      diagnostics: [],
    });
  });

  it('reports what the renderer drew short of the scene as diagnostics', async () => {
    const f = regionFixture();
    f.exportRegion.mockResolvedValue(
      exportOk(f.bytes, {
        outcomes: [omittedOutcome('42', degradation('image-budget-rejected'))],
      }),
    );
    const output = await capturePreparedScene({
      kind: 'region',
      channel: f,
      options: f.options,
      signal: f.controller.signal,
    });
    expect(output.diagnostics).toEqual([
      {
        kind: 'lossy-rendering',
        feature: 'image-budget-rejected',
        nodeId: '42',
      },
    ]);
  });

  it('preserves a failed export instead of returning an image with a guessed MIME', async () => {
    const f = regionFixture();
    f.exportRegion.mockResolvedValue(
      exportError({ kind: 'failed', detail: 'context lost' }, { outcomes: [] }),
    );
    await expect(
      capturePreparedScene({
        kind: 'region',
        channel: f,
        options: f.options,
        signal: f.controller.signal,
      }),
    ).rejects.toThrow('context lost');
  });
});
