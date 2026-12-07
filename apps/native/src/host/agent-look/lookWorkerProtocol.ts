import type { LocalAgentEditorWorkObservation, LocalAgentRenderResult } from '@repo/api-contracts/local-ai/helper';
import type { LookEditorAccess, RenderLookOffThread } from '@repo/product/agent-look';
import type { WorkspaceBackend } from '@repo/workspace';

export type LookOperation =
  | { kind: 'measurement-module' }
  | { kind: 'fonts'; tuples: Parameters<LookEditorAccess['residentFonts']>[0] }
  | { kind: 'image'; key: string }
  | { kind: 'native'; command: string; args: unknown };

export interface LookStart {
  request: Parameters<RenderLookOffThread>[0];
  backend: WorkspaceBackend;
  observe: boolean;
  encodeResponse?: boolean;
}
export type LookMessage =
  | { type: 'call'; operation: LookOperation }
  | { type: 'observation'; event: LocalAgentEditorWorkObservation }
  | { type: 'result'; result: LocalAgentRenderResult; json?: Uint8Array }
  | { type: 'failed'; detail: string };

export const errorDetail = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 2000);

/** A reply port belongs to one call and is closed on reply, failure or cancellation. */
export function callLookOwner<T>(
  target: MessagePort, operation: LookOperation, signal: AbortSignal, transfer: Transferable[] = [],
): Promise<T> {
  signal.throwIfAborted();
  const channel = new MessageChannel();
  return new Promise<T>((resolve, reject) => {
    const close = () => {
      channel.port1.close();
      signal.removeEventListener('abort', abort);
    };
    const abort = () => { close(); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    channel.port1.onmessage = ({ data }: MessageEvent<{ value: T } | { error: string }>) => {
      close();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.value);
    };
    channel.port1.onmessageerror = () => { close(); reject(new Error('Invalid look response')); };
    try {
      target.postMessage({ type: 'call', operation } satisfies LookMessage, [channel.port2, ...transfer]);
    } catch (error) {
      close();
      channel.port2.close();
      reject(error);
    }
  });
}

export async function answerLookCall(
  port: MessagePort, run: () => Promise<unknown>,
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
