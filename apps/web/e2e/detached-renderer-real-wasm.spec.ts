import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

interface PixelEvidence {
  readonly red: readonly number[];
  readonly green: readonly number[];
  readonly exterior: readonly number[];
}

interface RunEvidence {
  readonly ok: boolean;
  readonly pngBytes: readonly number[];
  readonly width: number;
  readonly height: number;
  readonly renderer: {
    readonly rendererId: string;
    readonly buildId: string;
    readonly backend: string;
    readonly colorProfile: string;
  };
  readonly pixels: PixelEvidence;
}

interface DetachedRendererProbeEvidence {
  readonly runs: readonly [RunEvidence, RunEvidence];
  readonly loaderCanvasesDistinct: boolean;
  readonly createdCanvasCount: number;
  readonly everyCreatedCanvasDisconnected: boolean;
  readonly connectedCanvasIdentityUnchanged: boolean;
  readonly connectedCanvasCountsDuring: readonly number[];
  readonly connectedCanvasCountBefore: number;
  readonly connectedCanvasCountAfter: number;
  readonly sentinel: {
    readonly dimensionsBefore: readonly [number, number];
    readonly dimensionsAfter: readonly [number, number];
    readonly pixelBefore: readonly number[];
    readonly pixelAfter: readonly number[];
  };
}

const fingerprintPath = fileURLToPath(
  new URL(
    '../../../packages/render-core/dist/.wasm-build-fingerprint',
    import.meta.url,
  ),
);

test('real detached WASM renders exact pixels without touching connected canvases', async ({
  page,
}) => {
  const fingerprint = (await readFile(fingerprintPath, 'utf8')).trim();
  expect(fingerprint).toMatch(/^[a-f0-9]{64}$/);

  await page.goto('/');
  const evidence = await page.evaluate(
    async (): Promise<DetachedRendererProbeEvidence> => {
      const probeUrl = ['/e2e/fixtures', 'detachedRendererProbe.ts'].join('/');
      const probe = (await import(/* @vite-ignore */ probeUrl)) as {
        runDetachedRendererRealWasmProbe(): Promise<DetachedRendererProbeEvidence>;
      };
      return probe.runDetachedRendererRealWasmProbe();
    },
  );

  expect(evidence.runs).toHaveLength(2);
  for (const run of evidence.runs) {
    expect(run.ok).toBe(true);
    expect(run.pngBytes.slice(0, 8)).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect([run.width, run.height]).toEqual([18, 10]);
    expect(run.renderer).toEqual({
      rendererId: 'render-core',
      buildId: `sha256:${fingerprint}`,
      backend: 'wasm-webgl2',
      colorProfile: 'srgb',
    });
    expect(run.pixels.red).toEqual([255, 0, 0, 255]);
    expect(run.pixels.green).toEqual([0, 255, 0, 255]);
    expect(run.pixels.exterior).toEqual([0, 0, 0, 0]);
  }

  expect(evidence.loaderCanvasesDistinct).toBe(true);
  expect(evidence.createdCanvasCount).toBe(4);
  expect(evidence.everyCreatedCanvasDisconnected).toBe(true);
  expect(evidence.connectedCanvasIdentityUnchanged).toBe(true);
  expect(evidence.connectedCanvasCountBefore).toBeGreaterThanOrEqual(1);
  expect(evidence.connectedCanvasCountAfter).toBe(
    evidence.connectedCanvasCountBefore,
  );
  expect(evidence.connectedCanvasCountsDuring).toEqual(
    Array(4).fill(evidence.connectedCanvasCountBefore),
  );
  expect(evidence.sentinel.dimensionsAfter).toEqual(
    evidence.sentinel.dimensionsBefore,
  );
  expect(evidence.sentinel.pixelAfter).toEqual(evidence.sentinel.pixelBefore);
});
