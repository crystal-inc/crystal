import {
  RPC_PROTOCOL,
  RPC_PROTOCOL_VERSION,
  isOpaqueRpcId,
  type CancellationReason,
  type JsonValue,
  type RpcTerminal,
  type RpcTerminalEnvelope,
} from './envelope';
import { encodeRpcEnvelope } from './codec';

export const MAX_REQUESTS_PER_SESSION = 4096;

export type RequestLedgerError =
  | { readonly kind: 'InvalidRequestId'; readonly requestId: string }
  | { readonly kind: 'DuplicateRequestId'; readonly requestId: string }
  | { readonly kind: 'UnknownRequestId'; readonly requestId: string }
  | { readonly kind: 'AlreadyTerminal'; readonly requestId: string }
  | { readonly kind: 'InvalidTerminal'; readonly requestId: string }
  | { readonly kind: 'LedgerCapacityExceeded'; readonly maxEntries: number };

export type RequestBeginResult =
  | { readonly ok: true; readonly effect: 'opened' }
  | { readonly ok: false; readonly error: RequestLedgerError };

export type RequestTerminalResult<T extends JsonValue = JsonValue> =
  | {
      readonly ok: true;
      readonly effect: 'terminal';
      readonly envelope: RpcTerminalEnvelope<T>;
    }
  | { readonly ok: false; readonly error: RequestLedgerError };

export class RequestLedger {
  readonly #states = new Map<string, 'active' | 'terminal'>();
  readonly #sessionId: string;
  readonly #maxEntries: number;

  constructor(sessionId: string, maxEntries = MAX_REQUESTS_PER_SESSION) {
    if (!isOpaqueRpcId(sessionId))
      throw new TypeError('invalid RPC session id');
    if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0)
      throw new TypeError('invalid request ledger capacity');
    this.#sessionId = sessionId;
    this.#maxEntries = maxEntries;
  }

  begin(requestId: string): RequestBeginResult {
    if (!isOpaqueRpcId(requestId))
      return { ok: false, error: { kind: 'InvalidRequestId', requestId } };
    if (this.#states.has(requestId))
      return { ok: false, error: { kind: 'DuplicateRequestId', requestId } };
    if (this.#states.size >= this.#maxEntries) {
      return {
        ok: false,
        error: { kind: 'LedgerCapacityExceeded', maxEntries: this.#maxEntries },
      };
    }
    this.#states.set(requestId, 'active');
    return { ok: true, effect: 'opened' };
  }

  complete<T extends JsonValue>(
    requestId: string,
    terminal: RpcTerminal<T>,
  ): RequestTerminalResult<T> {
    const state = this.#states.get(requestId);
    if (state === undefined)
      return { ok: false, error: { kind: 'UnknownRequestId', requestId } };
    if (state === 'terminal')
      return { ok: false, error: { kind: 'AlreadyTerminal', requestId } };
    const envelope: RpcTerminalEnvelope<T> = {
      protocol: RPC_PROTOCOL,
      version: RPC_PROTOCOL_VERSION,
      kind: 'terminal',
      sessionId: this.#sessionId,
      requestId,
      terminal,
    };
    if (!encodeRpcEnvelope(envelope).ok) {
      return { ok: false, error: { kind: 'InvalidTerminal', requestId } };
    }
    this.#states.set(requestId, 'terminal');
    return { ok: true, effect: 'terminal', envelope };
  }

  cancel(requestId: string, reason: CancellationReason): RequestTerminalResult {
    return this.complete(requestId, { status: 'cancelled', reason });
  }

  cancelAllActive(reason: CancellationReason): readonly RpcTerminalEnvelope[] {
    const active = [...this.#states.entries()]
      .filter((entry): entry is [string, 'active'] => entry[1] === 'active')
      .map(([requestId]) => requestId);
    return active.map((requestId) => {
      const result = this.cancel(requestId, reason);
      if (!result.ok)
        throw new Error(
          `active RPC request ${requestId} could not be cancelled`,
        );
      return result.envelope;
    });
  }
}
