import { afterEach, describe, expect, it } from 'vitest';
import {
  StandardRPCJsonSerializer,
  StandardRPCSerializer,
} from '@orpc/client/standard';
import type { CaptureResult } from '@repo/api-contracts';
import {
  reviveSourceIR,
  type SourceImportIR,
} from '@repo/engine/import';
import { textFragmentToPmJson } from '@repo/engine/nodes';
import { setIdGenerator } from '@repo/shared';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import { sampleTree } from '@repo/workspace/web-import/testing';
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
    const runner = createBackgroundTaskRunner({
      start: () => startFakeBackgroundWorker(BACKGROUND_TASKS),
    });
    const body = new TextEncoder().encode(
      JSON.stringify(
        new StandardRPCSerializer(new StandardRPCJsonSerializer()).serialize(
          capture,
        ),
      ),
    ).buffer;
    const parts: number[] = [];
    const converted = await convertCapturedPageInBackground(
      { kind: 'rpc-body', bytes: body },
      undefined,
      {
        run: (task, input, options) =>
          runner.run(task, input, {
            ...options,
            onPart: (part) => {
              parts.push((part as { nodes: unknown[] }).nodes.length);
              options?.onPart?.(part);
            },
          }),
      },
    );
    expect(parts.length).toBeGreaterThan(0);
    runner.dispose();
    expect(body.byteLength).toBe(0);
    expect(converted.warnings).toEqual([
      { code: 'EXTRACTOR_PARTIAL', message: 'partly' },
    ]);
    expect(comparable(reviveSourceIR(converted.ir))).toEqual(expected);
  });
});
