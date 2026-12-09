import { invoke } from '@tauri-apps/api/core';
import { createSameOriginModuleWorker } from '@repo/product/platform';
import type {
  DetachedRenderJob,
  RenderDetachedOffThread,
} from '@repo/product/detached-render';
import { defaultWorkspaceBackend } from '@repo/workspace';
import {
  answerRenderCall,
  type DetachedRenderMessage,
  type DetachedRenderOperation,
  type DetachedRenderStart,
  type DetachedRenderWorkerResult,
} from './detachedRenderWorkerProtocol';
import { getCompiledMeasurementModule } from '../render-core/textMeasurementCore';
import {
  wantsLookResponseBytes,
  receiveLookResponseBytes,
} from './lookResponseWire';
import { createDetachedRenderNativeSession } from './detachedRenderNativeSession';
import workerUrl from './detachedRender.worker.ts?worker&url';

type WorkerResult = DetachedRenderWorkerResult;
const unavailable = (job: DetachedRenderJob): WorkerResult => ({
  op: job.op,
  ok: false,
  reason: 'renderer-unavailable',
  detail: 'The isolated rendering worker is unavailable.',
});
const DEV_MODULE = './detachedRender.worker.ts';

/**
 * The host's one integration point for rendering away from the editor's thread: every detached
 * render job (a look, an export) runs in this worker, one at a time. Jobs waiting for admission
 * allocate neither workers nor native surfaces.
 */
export function createNativeDetachedRender(
  start = () =>
    createSameOriginModuleWorker(
      new URL(import.meta.env.DEV ? DEV_MODULE : workerUrl, import.meta.url),
      'detached-render',
    ),
  nativeInvoke = (command: string, args: unknown) =>
    invoke(command, args as Parameters<typeof invoke>[1]),
) {
  let worker: Worker | undefined;
  let busy = false;
  let leases = 0;
  let ready = false;
  const waiting = new Set<() => void>();
  const retire = () => {
    worker?.terminate();
    worker = undefined;
    ready = false;
  };

  const run: RenderDetachedOffThread = async (job, editor, signal, observe) => {
    signal.throwIfAborted();
    if (busy)
      await new Promise<void>((resolve, reject) => {
        const admit = () => {
          signal.removeEventListener('abort', withdraw);
          resolve();
        };
        const withdraw = () => {
          waiting.delete(admit);
          reject(signal.reason);
        };
        waiting.add(admit);
        signal.addEventListener('abort', withdraw, { once: true });
      });
    busy = true;
    const channel = new MessageChannel();
    const session = createDetachedRenderNativeSession(nativeInvoke);
    const lifetime = new AbortController();
    const bounded = AbortSignal.any([signal, lifetime.signal]);
    let cancel: (() => void) | undefined;
    try {
      signal.throwIfAborted();
      try {
        worker ??= start();
      } catch {
        return unavailable(job);
      }
      const target = worker;
      const result = await new Promise<WorkerResult>((resolve, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
        target.onerror = (event) => {
          if (ready) reject(new Error(event.message || 'Look worker failed'));
          else {
            retire();
            resolve(unavailable(job));
          }
        };
        target.onmessageerror = () =>
          reject(new Error('Invalid look worker message'));
        const begin = () => {
          const encodeResponse =
            job.op === 'render' && wantsLookResponseBytes(job);
          target.postMessage(
            {
              job,
              backend: defaultWorkspaceBackend(),
              encodeResponse,
              observe: !!observe,
            } satisfies DetachedRenderStart,
            [channel.port2],
          );
        };
        channel.port1.onmessageerror = () =>
          reject(new Error('Invalid look result'));
        channel.port1.onmessage = ({
          data,
          ports,
        }: MessageEvent<DetachedRenderMessage>) => {
          if (bounded.aborted) return;
          switch (data.type) {
            case 'result':
              if (
                data.json &&
                job.op === 'render' &&
                data.result.op === 'render'
              )
                receiveLookResponseBytes(job, data.result, data.json);
              resolve(data.result);
              break;
            case 'failed':
              reject(new Error(data.detail));
              break;
            case 'observation':
              try {
                observe?.(data.event);
              } catch {
                /* Diagnostics do not control the request. */
              }
              break;
            case 'call':
              answerRenderCall(
                ports[0]!,
                () => service(data.operation),
                (value) => (value instanceof ArrayBuffer ? [value] : []),
              );
              break;
          }
        };
        if (ready) begin();
        else {
          // The helper request owns the deadline, including worker boot.
          target.onmessage = ({ data }: MessageEvent<{ ready: boolean }>) => {
            if (typeof data?.ready !== 'boolean') return;
            if (!data.ready) {
              retire();
              resolve(unavailable(job));
              return;
            }
            ready = true;
            try {
              begin();
            } catch (error) {
              reject(error);
            }
          };
        }
      });
      return result;
    } catch (error) {
      retire();
      throw error;
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel);
      lifetime.abort();
      channel.port1.close();
      channel.port2.close();
      if (worker)
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
      await session.dispose().catch(() => undefined);
      const next = waiting.values().next();
      if (!next.done) {
        waiting.delete(next.value);
        next.value();
      } else {
        busy = false;
        if (!leases) retire();
      }
    }

    async function service(
      operation: DetachedRenderOperation,
    ): Promise<unknown> {
      bounded.throwIfAborted();
      switch (operation.kind) {
        case 'measurement-module':
          return getCompiledMeasurementModule();
        case 'image':
          return editor.images(operation.key);
        case 'fonts': {
          const fonts = editor.residentFonts(operation.tuples);
          // Keep the registry's buffers resident. Its resourceBytes getter expands bytes into JSON.
          return {
            missing: fonts.missing,
            faces: fonts.faces.map(
              ({
                family,
                weight,
                italic,
                bytes,
                hash,
                subsetTag,
                isFallback,
                bundled,
                unicodeRanges,
              }) => ({
                family,
                weight,
                italic,
                bytes,
                hash,
                subsetTag,
                isFallback,
                bundled,
                unicodeRanges,
              }),
            ),
          };
        }
        case 'native':
          return session.invoke(operation.command, operation.args);
      }
    }
  };
  return {
    run,
    retain() {
      leases++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--leases === 0 && !busy) retire();
      };
    },
  };
}

export const nativeDetachedRender = createNativeDetachedRender();
