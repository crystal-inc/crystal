/// <reference lib="webworker" />

import { encodeRpcEnvelope } from '../rpc/codec';
import { RPC_PROTOCOL, RPC_PROTOCOL_VERSION, type JsonValue } from '../rpc/envelope';
import {
  loadQuickJsGuest,
  type QuickJsGuestLimits,
  type QuickJsGuestProgram,
} from './generated/quickjsGuestLoader';

interface StartMessage {
  readonly kind: 'start';
  readonly sessionId: string;
  readonly wasmBytes: Uint8Array;
  readonly program: QuickJsGuestProgram;
  readonly limits: Readonly<QuickJsGuestLimits>;
}

interface HostMessage {
  readonly kind: 'host';
  readonly sessionId: string;
  readonly bytes: Uint8Array;
}

interface StopMessage {
  readonly kind: 'stop';
  readonly sessionId: string;
}

type InboundMessage = StartMessage | HostMessage | StopMessage;

let activeSession: string | undefined;

self.onmessage = (event: MessageEvent<InboundMessage>): void => {
  const message = event.data;
  if (!message || typeof message !== 'object' || typeof message.sessionId !== 'string') {
    self.close();
    return;
  }
  if (message.kind === 'stop') {
    if (message.sessionId === activeSession) self.close();
    return;
  }
  if (message.kind === 'host') {
    if (message.sessionId !== activeSession || !(message.bytes instanceof Uint8Array)) self.close();
    return;
  }
  if (message.kind !== 'start' || activeSession !== undefined || !(message.wasmBytes instanceof Uint8Array)) {
    self.close();
    return;
  }
  activeSession = message.sessionId;
  void run(message);
};

async function run(message: StartMessage): Promise<void> {
  try {
    const guest = await loadQuickJsGuest(message.wasmBytes, message.limits);
    self.postMessage({ kind: 'ready', sessionId: message.sessionId });
    const response = guest.execute(message.program);
    if (response.status === 'error') {
      self.postMessage({
        kind: 'failure',
        sessionId: message.sessionId,
        message: `${response.kind}: ${response.message}`,
      });
      return;
    }
    for (const [index, raw] of response.rpcCalls.entries()) {
      const call = parseGuestCall(raw);
      if (!call) throw new Error('guest emitted an invalid RPC call');
      const encoded = encodeRpcEnvelope({
        protocol: RPC_PROTOCOL,
        version: RPC_PROTOCOL_VERSION,
        kind: 'request',
        sessionId: message.sessionId,
        requestId: `${message.sessionId}:${index}`,
        method: call.method,
        params: call.payload,
      });
      if (!encoded.ok) throw new Error(`guest RPC rejected: ${encoded.error.kind}`);
      self.postMessage(
        { kind: 'rpc', sessionId: message.sessionId, bytes: encoded.bytes },
        { transfer: [encoded.bytes.buffer] },
      );
    }
    self.postMessage({ kind: 'complete', sessionId: message.sessionId });
  } catch (error) {
    self.postMessage({
      kind: 'failure',
      sessionId: message.sessionId,
      message: error instanceof Error ? error.message : 'plugin Worker failed',
    });
  }
}

function parseGuestCall(value: unknown): { readonly method: string; readonly payload: JsonValue } | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const call = value as { readonly method?: unknown; readonly payload?: unknown };
  if (typeof call.method !== 'string') return undefined;
  return { method: call.method, payload: call.payload as JsonValue };
}
