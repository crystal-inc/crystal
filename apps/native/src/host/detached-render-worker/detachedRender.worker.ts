import { LocalAgentRenderResultSchema } from '@repo/api-contracts/local-ai/helper';
import {
  resolveWorkerFonts,
  runDetachedRenderJob,
  type DetachedRenderEditorAccess,
} from '@repo/product/detached-render';
import { createRasterByteSource, createSceneRasterizer } from '@repo/renderer';
import { configureWorkspaceBackend } from '@repo/workspace';
import { setIdGenerator } from '@repo/shared';
import {
  createNativeTextMeasurementCore,
  instantiateMeasurementModule,
} from '../render-core/textMeasurementCore';
import { createDetachedRenderCoreHostNative } from '../detached-renderer/createDetachedRenderCoreHost.native';
import {
  callRenderOwner,
  errorDetail,
  type DetachedRenderMessage,
  type DetachedRenderStart,
} from './detachedRenderWorkerProtocol';

setIdGenerator(() => crypto.randomUUID());
self.onmessage = async ({ data, ports }: MessageEvent<DetachedRenderStart>) => {
  const port = ports[0]!;
  configureWorkspaceBackend(data.backend);
  const controller = new AbortController();
  const { signal } = controller;
  const post = (
    message: DetachedRenderMessage,
    transfer: Transferable[] = [],
  ) => port.postMessage(message, transfer);
  try {
    const host = createDetachedRenderCoreHostNative({
      createTextMeasurementCore: () =>
        createNativeTextMeasurementCore(() =>
          instantiateMeasurementModule(
            callRenderOwner<WebAssembly.Module>(
              port,
              { kind: 'measurement-module' },
              signal,
            ),
          ),
        ),
      invoke: (command, args) =>
        callRenderOwner(
          port,
          { kind: 'native', command, args },
          signal,
          args instanceof Uint8Array ? [args.buffer as ArrayBuffer] : [],
        ),
    });
    const result = await runDetachedRenderJob(data.job, {
      images: (key) => callRenderOwner(port, { kind: 'image', key }, signal),
      async loadFonts(usages) {
        const tuples = usages.map(({ family, weight, italic }) => ({
          family,
          weight,
          italic,
        }));
        const resident = await callRenderOwner<
          ReturnType<DetachedRenderEditorAccess['residentFonts']>
        >(port, { kind: 'fonts', tuples }, signal);
        return resolveWorkerFonts(usages, resident, signal);
      },
      rasterizer: createSceneRasterizer(host),
      createRasterByteSource,
      signal,
      ...(data.observe
        ? {
            observer: (event) =>
              post({
                type: 'observation',
                event: { ...event, execution: 'async' },
              }),
          }
        : {}),
    });
    if (result.op === 'export') {
      // An exported file moves to the editor; it is never copied.
      post(
        { type: 'result', result },
        result.ok ? [result.bytes.buffer as ArrayBuffer] : [],
      );
    } else if (
      data.encodeResponse &&
      LocalAgentRenderResultSchema.safeParse(result).success
    ) {
      // The response posted to Rust is exactly the value that passed the helper's schema.
      const json = new TextEncoder().encode(JSON.stringify(result));
      post({ type: 'result', result, json }, [json.buffer]);
    } else {
      post({ type: 'result', result });
    }
  } catch (error) {
    post({ type: 'failed', detail: errorDetail(error) });
  } finally {
    controller.abort();
    port.close();
  }
};
// WebKit can deliver a message before the worker's module graph has finished evaluation.
self.postMessage({
  ready:
    typeof OffscreenCanvas === 'function' &&
    typeof createImageBitmap === 'function' &&
    typeof OffscreenCanvas.prototype.convertToBlob === 'function' &&
    typeof FontFace === 'function',
});
