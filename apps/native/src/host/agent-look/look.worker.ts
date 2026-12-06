import { LocalAgentRenderResultSchema } from '@repo/api-contracts/local-ai/helper';
import { renderLookRequest, resolveWorkerLookFonts, type LookEditorAccess } from '@repo/product/agent-look';
import { createRasterByteSource, createSceneRasterizer } from '@repo/renderer';
import { configureWorkspaceBackend } from '@repo/workspace';
import { setIdGenerator } from '@repo/shared';
import { createNativeTextMeasurementCore, instantiateMeasurementModule } from '../render-core/textMeasurementCore';
import { createDetachedRenderCoreHostNative } from '../detached-renderer/createDetachedRenderCoreHost.native';
import { callLookOwner, errorDetail, type LookMessage, type LookStart } from './lookWorkerProtocol';

setIdGenerator(() => crypto.randomUUID());
self.onmessage = async ({ data, ports }: MessageEvent<LookStart>) => {
  const port = ports[0]!;
  configureWorkspaceBackend(data.backend);
  const controller = new AbortController();
  const { signal } = controller;
  const post = (message: LookMessage) => port.postMessage(message);
  try {
    const host = createDetachedRenderCoreHostNative({
      createTextMeasurementCore: () => createNativeTextMeasurementCore(() =>
        instantiateMeasurementModule(callLookOwner<WebAssembly.Module>(port, { kind: 'measurement-module' }, signal))),
      invoke: (command, args) => callLookOwner(port, { kind: 'native', command, args }, signal,
        args instanceof Uint8Array ? [args.buffer as ArrayBuffer] : []),
    });
    const result = await renderLookRequest(data.request, {
      images: (key) => callLookOwner(port, { kind: 'image', key }, signal),
      async loadFonts(usages) {
        const tuples = usages.map(({ family, weight, italic }) => ({ family, weight, italic }));
        const resident = await callLookOwner<ReturnType<LookEditorAccess['residentFonts']>>(port, { kind: 'fonts', tuples }, signal);
        return resolveWorkerLookFonts(usages, resident, signal);
      },
      rasterizer: createSceneRasterizer(host),
      createRasterByteSource,
      signal,
      observer: data.observe ? (event) => post({ type: 'observation', event: { ...event, execution: 'async' } }) : undefined,
    });
    if (data.encodeResponse && LocalAgentRenderResultSchema.safeParse(result).success) {
      // The response posted to Rust is exactly the value that passed the helper's schema.
      const json = new TextEncoder().encode(JSON.stringify(result));
      port.postMessage({ type: 'result', result, json } satisfies LookMessage, [json.buffer]);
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
self.postMessage({ ready: typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function' &&
  typeof OffscreenCanvas.prototype.convertToBlob === 'function' && typeof FontFace === 'function' });
