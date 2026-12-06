import { invoke } from '@tauri-apps/api/core';
import { createSameOriginModuleWorker } from '@repo/product/platform';
import type { RenderLookOffThread } from '@repo/product/agent-look';
import { defaultWorkspaceBackend } from '@repo/workspace';
import { answerLookCall, type LookMessage, type LookOperation, type LookStart } from './lookWorkerProtocol';
import { getCompiledMeasurementModule } from '../render-core/textMeasurementCore';
import { wantsLookResponseBytes, receiveLookResponseBytes } from './lookResponseWire';
import { createLookNativeSession } from './lookNativeSession';
import workerUrl from './look.worker.ts?worker&url';

type WorkerResult = Awaited<ReturnType<RenderLookOffThread>>;
const unavailable = (): WorkerResult => ({
  op: 'render', ok: false, reason: 'renderer-unavailable',
  detail: 'The isolated rendering worker is unavailable.',
});
const DEV_MODULE = './look.worker.ts';

/** At most one look renders at a time. Jobs waiting for admission allocate neither workers nor native surfaces. */
export function createNativeAgentLook(
  start = () => createSameOriginModuleWorker(new URL(import.meta.env.DEV ? DEV_MODULE : workerUrl, import.meta.url), 'agent-look'),
  nativeInvoke = (command: string, args: unknown) => invoke(command, args as Parameters<typeof invoke>[1]),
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

  const run: RenderLookOffThread = async (request, editor, signal, observe) => {
    signal.throwIfAborted();
    if (busy) await new Promise<void>((resolve, reject) => {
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
    const session = createLookNativeSession(nativeInvoke);
    const lifetime = new AbortController();
    const bounded = AbortSignal.any([signal, lifetime.signal]);
    let cancel: (() => void) | undefined;
    try {
      signal.throwIfAborted();
      try { worker ??= start(); } catch { return unavailable(); }
      const target = worker;
      const result = await new Promise<WorkerResult>((resolve, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
        target.onerror = (event) => {
          if (ready) reject(new Error(event.message || 'Look worker failed'));
          else { retire(); resolve(unavailable()); }
        };
        target.onmessageerror = () => reject(new Error('Invalid look worker message'));
        const begin = () => {
          target.postMessage({ request, backend: defaultWorkspaceBackend(), encodeResponse: wantsLookResponseBytes(request), observe: !!observe } satisfies LookStart, [channel.port2]);
        };
        channel.port1.onmessageerror = () => reject(new Error('Invalid look result'));
        channel.port1.onmessage = ({ data, ports }: MessageEvent<LookMessage>) => {
          if (bounded.aborted) return;
          switch (data.type) {
            case 'result':
              if (data.json) receiveLookResponseBytes(request, data.result, data.json);
              resolve(data.result);
              break;
            case 'failed': reject(new Error(data.detail)); break;
            case 'observation':
              try { observe?.(data.event); } catch { /* Diagnostics do not control the request. */ }
              break;
            case 'call':
              void answerLookCall(ports[0]!, () => service(data.operation),
                value => value instanceof ArrayBuffer ? [value] : []);
              break;
          }
        };
        if (ready) begin();
        else {
          // The helper request owns the deadline, including worker boot.
          target.onmessage = ({ data }: MessageEvent<{ ready: boolean }>) => {
            if (typeof data?.ready !== 'boolean') return;
            if (!data.ready) { retire(); resolve(unavailable()); return; }
            ready = true;
            try { begin(); } catch (error) { reject(error); }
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
      if (worker) worker.onmessage = worker.onerror = worker.onmessageerror = null;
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

    async function service(operation: LookOperation): Promise<unknown> {
      bounded.throwIfAborted();
      switch (operation.kind) {
        case 'measurement-module': return getCompiledMeasurementModule();
        case 'image': return editor.images(operation.key);
        case 'fonts': {
          const fonts = editor.residentFonts(operation.tuples);
          // Keep the registry's buffers resident. Its resourceBytes getter expands bytes into JSON.
          return { missing: fonts.missing, faces: fonts.faces.map(
            ({ family, weight, italic, bytes, hash, subsetTag, isFallback, bundled, unicodeRanges }) =>
              ({ family, weight, italic, bytes, hash, subsetTag, isFallback, bundled, unicodeRanges }),
          ) };
        }
        case 'native': return session.invoke(operation.command, operation.args);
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

export const nativeAgentLook = createNativeAgentLook();
