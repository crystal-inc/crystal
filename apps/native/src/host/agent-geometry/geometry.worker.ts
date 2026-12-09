import {
  createIsolatedGeometrySession,
  LocalAgentEditorRequestError,
} from '@repo/product/isolated-geometry';
import {
  createWorkerGeometryFonts,
  type NativeGeometryFontPacket,
} from '../render-core/nativeGeometryFonts';
import type {
  GeometryWorkerCommand,
  GeometryWorkerReply,
} from './geometryWorkerProtocol';

const geometry = createIsolatedGeometrySession();
const fonts = createWorkerGeometryFonts();
const controllers = new Map<number, AbortController>();
let waiting:
  | {
      id: number;
      resolve(packet: NativeGeometryFontPacket): void;
      reject(reason: unknown): void;
    }
  | undefined;
const reply = (message: GeometryWorkerReply) => self.postMessage(message);

function withdraw(id: number) {
  const controller = controllers.get(id);
  controller?.abort();
  if (waiting?.id !== id) return;
  waiting.reject(controller?.signal.reason ?? new Error('Fonts withdrawn'));
  waiting = undefined;
}

function failure(id: number, error: unknown, signal?: AbortSignal) {
  const domain = error instanceof LocalAgentEditorRequestError;
  reply({
    type: 'error',
    id,
    code: domain ? error.code : 'failed',
    detail: error instanceof Error ? error.message : String(error),
    // An abandoned request may stop anywhere; any other unexpected throw leaves
    // this worker's font or scene state unknown.
    fatal: !domain && !signal?.aborted,
    cursor: fonts.cursor(),
  });
}

self.onmessage = async ({ data }: MessageEvent<GeometryWorkerCommand>) => {
  const { id } = data;
  switch (data.type) {
    case 'fonts':
      if (!data.packet) withdraw(id);
      else if (waiting?.id === id) {
        waiting.resolve(data.packet);
        waiting = undefined;
      }
      return;
    case 'cancel':
      withdraw(id);
      return;
    case 'prime':
      try {
        await fonts.prepare(data.packet);
        reply({ type: 'primed', id, cursor: fonts.cursor() });
      } catch (error) {
        failure(id, error);
      }
      return;
  }
  const controller = new AbortController();
  controllers.set(id, controller);
  try {
    const result = await geometry.measure(
      data.request,
      {
        signal: controller.signal,
        loadFonts: async (usages) => {
          const packet = await new Promise<NativeGeometryFontPacket>(
            (resolve, reject) => {
              waiting = { id, resolve, reject };
              reply({ type: 'fonts-needed', id, usages });
            },
          );
          return fonts.prepare(packet);
        },
        observer: data.observe
          ? (event) =>
              reply({
                type: 'observation',
                id,
                event: { ...event, execution: 'async' },
              })
          : undefined,
      },
      () => null,
    );
    reply({ type: 'result', id, result, cursor: fonts.cursor() });
  } catch (error) {
    failure(id, error, controller.signal);
  } finally {
    controllers.delete(id);
  }
};

// WebKit may deliver messages while imported modules are still evaluating.
reply({ type: 'ready' });
