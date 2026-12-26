/// <reference lib="webworker" />

import { decodeRpcEnvelope, encodeRpcEnvelope } from '../rpc/codec';
import {
  RPC_PROTOCOL,
  RPC_PROTOCOL_VERSION,
  type JsonValue,
} from '../rpc/envelope';
import {
  loadQuickJsGuest,
  type QuickJsGuest,
  type QuickJsGuestLimits,
  type QuickJsGuestProgram,
  type QuickJsGuestResponse,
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
let activeGuest: QuickJsGuest | undefined;
const pendingRequests = new Map<string, number>();

self.onmessage = (event: MessageEvent<InboundMessage>): void => {
  const message = event.data;
  if (
    !message ||
    typeof message !== 'object' ||
    typeof message.sessionId !== 'string'
  ) {
    self.close();
    return;
  }
  if (message.kind === 'stop') {
    if (message.sessionId === activeSession) {
      activeGuest?.stop();
      self.close();
    }
    return;
  }
  if (message.kind === 'host') {
    if (
      message.sessionId !== activeSession ||
      !(message.bytes instanceof Uint8Array) ||
      !activeGuest
    ) {
      self.close();
      return;
    }
    handleHostResponse(message, activeGuest);
    return;
  }
  if (
    message.kind !== 'start' ||
    activeSession !== undefined ||
    !(message.wasmBytes instanceof Uint8Array)
  ) {
    self.close();
    return;
  }
  activeSession = message.sessionId;
  void run(message);
};
// WebKit can drop a start message posted before the module installs its handler.
// This precedes the session-bound 'ready' sent after WASM initialization.
self.postMessage({ kind: 'started' });

async function run(message: StartMessage): Promise<void> {
  try {
    const guest = await loadQuickJsGuest(message.wasmBytes, message.limits);
    activeGuest = guest;
    self.postMessage({ kind: 'ready', sessionId: message.sessionId });
    emitGuestResponse(message.sessionId, guest.start(message.program));
  } catch (error) {
    fail(
      message.sessionId,
      error instanceof Error ? error.message : 'plugin Worker failed',
    );
  }
}

function emitGuestResponse(
  sessionId: string,
  response: QuickJsGuestResponse,
): void {
  if (response.status === 'error') {
    fail(sessionId, `${response.kind}: ${response.message}`);
    return;
  }
  if (response.status === 'stopped') return;
  try {
    for (const raw of response.rpcCalls) {
      const call = parseGuestCall(raw);
      if (!call) throw new Error('guest emitted an invalid RPC call');
      const requestId = `${sessionId}:${call.sequence}`;
      if (pendingRequests.has(requestId))
        throw new Error('guest reused an RPC sequence');
      pendingRequests.set(requestId, call.sequence);
      const encoded = encodeRpcEnvelope({
        protocol: RPC_PROTOCOL,
        version: RPC_PROTOCOL_VERSION,
        kind: 'request',
        sessionId,
        requestId,
        method: call.method,
        params: call.payload,
      });
      if (!encoded.ok)
        throw new Error(`guest RPC rejected: ${encoded.error.kind}`);
      self.postMessage(
        { kind: 'rpc', sessionId, bytes: encoded.bytes },
        { transfer: [encoded.bytes.buffer] },
      );
    }
    if (response.status === 'completed') {
      self.postMessage({ kind: 'complete', sessionId });
    }
  } catch (error) {
    fail(
      sessionId,
      error instanceof Error ? error.message : 'plugin Worker failed',
    );
  }
}

function handleHostResponse(message: HostMessage, guest: QuickJsGuest): void {
  const decoded = decodeRpcEnvelope(message.bytes);
  if (
    !decoded.ok ||
    decoded.envelope.sessionId !== message.sessionId ||
    decoded.envelope.kind !== 'terminal'
  ) {
    fail(message.sessionId, 'host RPC protocol violation');
    return;
  }
  const sequence = pendingRequests.get(decoded.envelope.requestId);
  if (sequence === undefined) {
    fail(message.sessionId, 'host completed an unknown RPC request');
    return;
  }
  pendingRequests.delete(decoded.envelope.requestId);
  const terminal = decoded.envelope.terminal;
  if (terminal.status === 'success') {
    emitGuestResponse(
      message.sessionId,
      guest.resolve(sequence, true, terminal.value),
    );
  } else if (terminal.status === 'error') {
    emitGuestResponse(
      message.sessionId,
      guest.resolve(sequence, false, terminal.error),
    );
  } else {
    emitGuestResponse(
      message.sessionId,
      guest.resolve(sequence, false, {
        kind: 'RuntimeFailure',
        message: `host cancelled RPC request (${terminal.reason})`,
      }),
    );
  }
}

function fail(sessionId: string, message: string): void {
  activeGuest?.stop();
  activeGuest = undefined;
  pendingRequests.clear();
  self.postMessage({ kind: 'failure', sessionId, message });
}

function parseGuestCall(value: unknown):
  | {
      readonly sequence: number;
      readonly method: string;
      readonly payload: JsonValue;
    }
  | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const call = value as {
    readonly sequence?: unknown;
    readonly method?: unknown;
    readonly payload?: unknown;
  };
  if (
    !Number.isSafeInteger(call.sequence) ||
    (call.sequence as number) < 0 ||
    typeof call.method !== 'string'
  ) {
    return undefined;
  }
  return {
    sequence: call.sequence as number,
    method: call.method,
    payload: call.payload as JsonValue,
  };
}
