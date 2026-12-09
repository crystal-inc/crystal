import { afterEach, describe, expect, it } from 'vitest';
import {
  StandardRPCJsonSerializer,
  StandardRPCSerializer,
} from '@orpc/client/standard';
import type { CaptureResult, WebImportLayerTree } from '@repo/api-contracts';
import type { SourceImportIR } from '@repo/engine/import';
import { textFragmentToPmJson } from '@repo/engine/nodes';
import { bytesToBase64, decodeDataUrl, setIdGenerator } from '@repo/shared';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import {
  SAMPLE_ASSET_DATA_URL,
  sampleTree,
} from '@repo/workspace/web-import/testing';
import { HEIC_BYTES } from '@test/shared/images/_imageBytes';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';
import { convertCapturedPageInBackground } from '@/features/web-import/background/convertCapturedPageInBackground';
import { BACKGROUND_TASKS } from '@/shared/background/backgroundTaskRegistry';
import { createBackgroundTaskRunner } from '@/shared/background/runBackgroundTask';
import { startFakeBackgroundWorker } from '../../../shared/background/_fakeBackgroundWorker';

const counter = () => {
  let next = 0;
  setIdGenerator(() => `id-${++next}`);
};

afterEach(() => counter());

const SLICES = { budgetMs: 8, yield: () => Promise.resolve() };

/** A runner over a fake worker that crosses a real structured-clone boundary. */
function fakeWorkerRunner(onPartSize?: (size: number) => void) {
  const runner = createBackgroundTaskRunner({
    start: () => startFakeBackgroundWorker(BACKGROUND_TASKS),
  });
  return {
    dispose: () => runner.dispose(),
    run: ((task, input, options) =>
      runner.run(task, input, {
        ...options,
        onPart: (part) => {
          onPartSize?.((part as { nodes: unknown[] }).nodes.length);
          options?.onPart?.(part);
        },
      })) as typeof runner.run,
  };
}

/** The IR with every text body as ProseMirror JSON, for comparing. */
const comparable = (ir: SourceImportIR) => ({
  ...ir,
  pages: ir.pages.map((page) => ({
    ...page,
    nodes: page.nodes.map((node) =>
      node.components.text
        ? {
            ...node,
            components: {
              ...node.components,
              text: {
                ...node.components.text,
                doc: textFragmentToPmJson(node.components.text.doc),
              },
            },
          }
        : node,
    ),
  })),
});

const capture: CaptureResult = {
  layerTree: sampleTree,
  warnings: [{ code: 'EXTRACTOR_PARTIAL', message: 'partly' }],
  metrics: { captureMs: 1, viewportWidth: 1440 },
} as CaptureResult;

describe('converting a captured page in the background', () => {
  it('lands the same IR as converting it on this thread, across a real worker boundary', async () => {
    counter();
    const expected = comparable(
      await convertWebLayersToSourceIR(sampleTree, {
        resolveFontFamily: resolveAvailableFontFamily,
      }),
    );
    expect(expected.pages[0]!.nodes.some((n) => n.components.text)).toBe(true);
    expect(expected.assets.size).toBeGreaterThan(0);

    counter();
    const parts: number[] = [];
    const runner = fakeWorkerRunner((size) => parts.push(size));
    const body = new TextEncoder().encode(
      JSON.stringify(
        new StandardRPCSerializer(new StandardRPCJsonSerializer()).serialize(
          capture,
        ),
      ),
    ).buffer;
    const converted = await convertCapturedPageInBackground(
      { source: { kind: 'rpc-body', bytes: body } },
      { slices: SLICES, runner },
    );
    runner.dispose();
    expect(parts.length).toBeGreaterThan(0);
    expect(body.byteLength).toBe(0);
    if (!converted.ok) throw new Error('expected a conversion');
    expect(converted.warnings).toEqual([
      { code: 'EXTRACTOR_PARTIAL', message: 'partly' },
    ]);
    expect(comparable(converted.ir)).toEqual(expected);
  });

  it("checks a device's capture there and lands the same IR, roots renamed and validated", async () => {
    counter();
    const converted = await convertWebLayersToSourceIR(sampleTree, {
      resolveFontFamily: resolveAvailableFontFamily,
    });
    const roots = new Set(converted.pages[0]!.rootIds);
    const expected = comparable({
      ...converted,
      pages: converted.pages.map((page, index) =>
        index === 0
          ? {
              ...page,
              nodes: page.nodes.map((node) =>
                roots.has(node.id) ? { ...node, name: 'Example' } : node,
              ),
            }
          : page,
      ),
    });

    counter();
    const runner = fakeWorkerRunner();
    const outcome = await convertCapturedPageInBackground(
      {
        source: {
          kind: 'device-capture',
          layerTree: sampleTree,
          warnings: [{ code: 'EXTRACTOR_PARTIAL', message: 'partly' }, 'plain'],
        },
        rootName: 'Example',
        validate: true,
      },
      { slices: SLICES, runner },
    );
    runner.dispose();
    if (!outcome.ok) throw new Error('expected a conversion');
    expect(outcome.warnings).toEqual([
      { code: 'EXTRACTOR_PARTIAL', message: 'partly' },
      { message: 'plain' },
    ]);
    expect(comparable(outcome.ir)).toEqual(expected);
  });

  it("answers a device's tree that breaks the contract as a problem, not a throw", async () => {
    const runner = fakeWorkerRunner();
    const outcome = await convertCapturedPageInBackground(
      {
        source: {
          kind: 'device-capture',
          layerTree: { root: 'not a layer' },
          warnings: [],
        },
      },
      { slices: SLICES, runner },
    );
    runner.dispose();
    expect(outcome).toEqual({ ok: false, problem: 'layer-tree' });
  });

  it('keeps a document image as it is and leaves out one no decoder there reads, by its asset id', async () => {
    const heic = `data:image/heic;base64,${bytesToBase64(HEIC_BYTES)}`;
    const root = sampleTree.root;
    if (root.kind !== 'frame') throw new Error('expected a frame root');
    const tree: WebImportLayerTree = {
      ...sampleTree,
      assets: [...sampleTree.assets, { id: 'asset-heic', dataUrl: heic }],
      root: {
        ...root,
        children: [
          ...root.children,
          {
            kind: 'image',
            name: 'Phone photo',
            rect: { x: 220, y: 80, width: 100, height: 100 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            assetId: 'asset-heic',
          },
        ],
      },
    };
    const runner = fakeWorkerRunner();
    const outcome = await convertCapturedPageInBackground(
      {
        source: { kind: 'capture', capture: { layerTree: tree, warnings: [] } },
      },
      { slices: SLICES, runner },
    );
    runner.dispose();
    if (!outcome.ok) throw new Error('expected a conversion');
    const png = decodeDataUrl(SAMPLE_ASSET_DATA_URL);
    if (!png.ok) throw new Error('expected the sample PNG');
    expect([...outcome.ir.assets.values()]).toEqual([png.bytes]);
    const photo = outcome.ir.pages[0]!.nodes.find(
      (node) => node.name === 'Phone photo',
    );
    expect(photo).toBeDefined();
    expect(outcome.ir.pages[0]!.imageNodeAssets.has(photo!.id)).toBe(false);
  });
});
