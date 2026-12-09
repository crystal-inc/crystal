import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  MAX_RPC_MESSAGE_BYTES,
  RPC_PROTOCOL,
  RPC_PROTOCOL_VERSION,
  RequestLedger,
  decodeRpcEnvelope,
  encodeRpcEnvelope,
  parseOpaqueDocumentHandle,
  type RpcEnvelope,
  type RpcTerminal,
} from '../../src';

const request = (overrides: Partial<RpcEnvelope> = {}): RpcEnvelope =>
  ({
    protocol: RPC_PROTOCOL,
    version: RPC_PROTOCOL_VERSION,
    kind: 'request',
    sessionId: 'session_1',
    requestId: 'request_1',
    method: 'document.read',
    params: { handle: 'node_1' },
    ...overrides,
  }) as RpcEnvelope;

describe('plugin RPC codec', () => {
  it('round-trips a closed versioned request', () => {
    const encoded = encodeRpcEnvelope(request());
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    expect(decodeRpcEnvelope(encoded.bytes)).toEqual({
      ok: true,
      envelope: request(),
    });
  });

  it.each([
    [{ ...request(), protocol: 'other' }, 'ProtocolMismatch'],
    [{ ...request(), version: 2 }, 'VersionMismatch'],
    [{ ...request(), extra: true }, 'InvalidEnvelope'],
    [{ ...request(), method: 'unknown.method' }, 'UnknownRpcMethod'],
    [{ ...request(), requestId: '' }, 'InvalidEnvelope'],
  ] as const)('rejects an invalid envelope %#', (value, kind) => {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    expect(decodeRpcEnvelope(bytes)).toMatchObject({
      ok: false,
      error: { kind },
    });
  });

  it('rejects malformed JSON and checks the byte ceiling before parsing', () => {
    expect(decodeRpcEnvelope(new TextEncoder().encode('{'))).toMatchObject({
      ok: false,
      error: { kind: 'MalformedJson' },
    });
    expect(
      decodeRpcEnvelope(new Uint8Array(MAX_RPC_MESSAGE_BYTES + 1)),
    ).toEqual({
      ok: false,
      error: {
        kind: 'MessageTooLarge',
        bytes: MAX_RPC_MESSAGE_BYTES + 1,
        maxBytes: MAX_RPC_MESSAGE_BYTES,
      },
    });
  });

  it('rejects non-JSON host objects instead of coercing them during encoding', () => {
    expect(
      encodeRpcEnvelope(request({ params: new Date() } as never)),
    ).toMatchObject({
      ok: false,
      error: { kind: 'InvalidEnvelope' },
    });
    const hostile: Record<string, unknown> = {};
    Object.defineProperty(hostile, 'value', {
      enumerable: true,
      get: () => {
        throw new Error('getter ran');
      },
    });
    expect(() =>
      encodeRpcEnvelope(request({ params: hostile } as never)),
    ).not.toThrow();
    expect(
      encodeRpcEnvelope(request({ params: hostile } as never)),
    ).toMatchObject({
      ok: false,
      error: { kind: 'InvalidEnvelope' },
    });
  });

  it('accepts only string document handles and returns an opaque value', () => {
    expect(parseOpaqueDocumentHandle('node_1')).toEqual({
      ok: true,
      handle: 'node_1',
    });
    expect(parseOpaqueDocumentHandle({ id: 'node_1' })).toMatchObject({
      ok: false,
    });
    expect(parseOpaqueDocumentHandle('')).toMatchObject({ ok: false });
    expect(parseOpaqueDocumentHandle('bad\0handle')).toMatchObject({
      ok: false,
    });
  });
});

describe('RequestLedger', () => {
  const success: RpcTerminal = { status: 'success', value: { ok: true } };

  it('emits exactly one terminal response and rejects duplicate IDs and late replies', () => {
    const ledger = new RequestLedger('session_1');
    expect(ledger.begin('request_1')).toEqual({ ok: true, effect: 'opened' });
    expect(ledger.begin('request_1')).toMatchObject({
      ok: false,
      error: { kind: 'DuplicateRequestId' },
    });

    const terminal = ledger.complete('request_1', success);
    expect(terminal).toEqual({
      ok: true,
      effect: 'terminal',
      envelope: {
        protocol: RPC_PROTOCOL,
        version: RPC_PROTOCOL_VERSION,
        kind: 'terminal',
        sessionId: 'session_1',
        requestId: 'request_1',
        terminal: success,
      },
    });
    expect(ledger.complete('request_1', success)).toMatchObject({
      ok: false,
      error: { kind: 'AlreadyTerminal' },
    });
    expect(ledger.cancel('request_1', 'timeout')).toMatchObject({
      ok: false,
      error: { kind: 'AlreadyTerminal' },
    });
  });

  it('makes the first cancellation/reply win and rejects unknown request IDs', () => {
    const ledger = new RequestLedger('session_1');
    expect(ledger.cancel('missing', 'host-request')).toMatchObject({
      ok: false,
      error: { kind: 'UnknownRequestId' },
    });
    ledger.begin('request_1');
    expect(ledger.cancel('request_1', 'plugin-request')).toMatchObject({
      ok: true,
      envelope: { terminal: { status: 'cancelled', reason: 'plugin-request' } },
    });
    expect(ledger.complete('request_1', success)).toMatchObject({
      ok: false,
      error: { kind: 'AlreadyTerminal' },
    });
  });

  it('does not close a request for a malformed terminal payload', () => {
    const ledger = new RequestLedger('session_1');
    ledger.begin('request_1');
    expect(
      ledger.complete('request_1', {
        status: 'success',
        value: undefined,
      } as never),
    ).toMatchObject({
      ok: false,
      error: { kind: 'InvalidTerminal' },
    });
    expect(ledger.complete('request_1', success)).toMatchObject({ ok: true });
  });

  it('cancels every active request exactly once when the runtime is killed', () => {
    const ledger = new RequestLedger('session_1');
    ledger.begin('request_1');
    ledger.begin('request_2');
    ledger.complete('request_2', success);
    ledger.begin('request_3');

    expect(
      ledger
        .cancelAllActive('session-closed')
        .map((envelope) => envelope.requestId),
    ).toEqual(['request_1', 'request_3']);
    expect(ledger.cancelAllActive('session-closed')).toEqual([]);
    expect(ledger.complete('request_1', success)).toMatchObject({
      ok: false,
      error: { kind: 'AlreadyTerminal' },
    });
  });

  it('property: arbitrary races emit at most one terminal response per request', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom('success', 'error', 'cancel') as fc.Arbitrary<
            'success' | 'error' | 'cancel'
          >,
          {
            maxLength: 100,
          },
        ),
        (events) => {
          const ledger = new RequestLedger('session_1');
          ledger.begin('request_1');
          const emitted = events.flatMap((event) => {
            const result =
              event === 'cancel'
                ? ledger.cancel('request_1', 'timeout')
                : ledger.complete(
                    'request_1',
                    event === 'success'
                      ? { status: 'success', value: null }
                      : { status: 'error', error: { kind: 'HostFailure' } },
                  );
            return result.ok ? [result.envelope] : [];
          });
          expect(emitted).toHaveLength(events.length === 0 ? 0 : 1);
        },
      ),
    );
  });
});
