import type { LocalAgentEditorWorkObservation } from '@repo/api-contracts/local-ai/helper';
import type {
  DetachedRenderEditorAccess,
  DetachedRenderJob,
  RenderDetachedOffThread,
} from '@repo/product/detached-render';
import type { WorkspaceBackend } from '@repo/workspace';

export type DetachedRenderOperation =
  | { kind: 'measurement-module' }
  | {
      kind: 'fonts';
      tuples: Parameters<DetachedRenderEditorAccess['residentFonts']>[0];
    }
  | { kind: 'image'; key: string }
  | { kind: 'native'; command: string; args: unknown };

export type DetachedRenderWorkerResult = Awaited<
  ReturnType<RenderDetachedOffThread>
>;

export interface DetachedRenderStart {
  job: DetachedRenderJob;
  backend: WorkspaceBackend;
  observe: boolean;
  /** A look the helper delivers as checked JSON bytes; never set for another job. */
  encodeResponse?: boolean;
}
export type DetachedRenderMessage =
  | { type: 'call'; operation: DetachedRenderOperation }
  | { type: 'observation'; event: LocalAgentEditorWorkObservation }
  | { type: 'result'; result: DetachedRenderWorkerResult; json?: Uint8Array }
  | { type: 'failed'; detail: string };

export const errorDetail = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 2000);

/** A reply port belongs to one call and is closed on reply, failure or cancellation. */
export function callRenderOwner<T>(
  target: MessagePort,
  operation: DetachedRenderOperation,
  signal: AbortSignal,
  transfer: Transferable[] = [],
): Promise<T> {
  signal.throwIfAborted();
  const channel = new MessageChannel();
  return new Promise<T>((resolve, reject) => {
    const close = () => {
      channel.port1.close();
      signal.removeEventListener('abort', abort);
    };
    const abort = () => {
      close();
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    channel.port1.onmessage = ({
      data,
    }: MessageEvent<{ value: T } | { error: string }>) => {
      close();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.value);
    };
    channel.port1.onmessageerror = () => {
      close();
      reject(new Error('Invalid detached render response'));
    };
    try {
      target.postMessage(
        { type: 'call', operation } satisfies DetachedRenderMessage,
        [channel.port2, ...transfer],
      );
    } catch (error) {
      close();
      channel.port2.close();
      reject(error);
    }
  });
}

export async function answerRenderCall(
  port: MessagePort,
  run: () => Promise<unknown>,
  transfers: (value: unknown) => Transferable[] = () => [],
) {
  try {
    const value = await run();
    port.postMessage({ value }, transfers(value));
  } catch (error) {
    port.postMessage({ error: errorDetail(error) });
  } finally {
    port.close();
  }
}
