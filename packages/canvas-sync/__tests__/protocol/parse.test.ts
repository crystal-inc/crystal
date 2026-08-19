import { describe, expect, it } from 'vitest';
import {
  clientMessage,
  encodeFrame,
  hostMessage,
  LOCAL_API_CHANNEL,
  LOCAL_API_PROTOCOL_VERSION,
  MAX_FRAME_LENGTH,
  MAX_OBSERVED_NODES,
  MAX_TEXT_LENGTH,
} from '../../src/protocol';
import { parseClientFrame, parseHostFrame } from '../../src/protocol/parse';

const envelope = { channel: LOCAL_API_CHANNEL, protocolVersion: LOCAL_API_PROTOCOL_VERSION, id: 'f1' };

describe('parseClientFrame', () => {
  it('round-trips every message the vocabulary contains', () => {
    const hello = clientMessage('session.hello', 'f1', { client: { name: 'probe', version: '1.0.0' } });
    const pair = clientMessage('page.pair', 'f2', {
      pageKey: 'page-1',
      pageName: 'Cover',
      nodes: [{ nodeKey: 'n1', kind: 'rectangle', name: 'Hero', x: 1, y: 2 }],
    });
    const state = clientMessage('page.state', 'f3', {
      pageKey: 'page-1',
      observedAt: 1234,
      nodes: [{ nodeKey: 'n1', kind: 'rectangle', name: 'Hero', x: 3, y: 4 }],
    });

    const written = clientMessage('page.written', 'f4', {
      pageKey: 'page-1',
      observedAt: 2345,
      applied: 1,
      rejected: [{ nodeKey: 'n2', kind: 'rectangle', name: 'Gone', reason: 'UnmappedNode' }],
      nodes: [{ nodeKey: 'n1', kind: 'rectangle', name: 'Hero', x: 5, y: 6 }],
    });

    for (const message of [hello, pair, state, written]) {
      const parsed = parseClientFrame(encodeFrame(message));
      expect(parsed.ok, `${message.kind} round-trips`).toBe(true);
      if (parsed.ok) expect(parsed.message).toEqual(message);
    }
  });

  it('accepts an already-decoded value as well as the wire string', () => {
    const message = clientMessage('session.hello', 'f1', { client: { name: 'probe', version: '1.0.0' } });
    expect(parseClientFrame(message)).toEqual({ ok: true, message });
  });

  it.each([
    ['not JSON at all', '{', 'MalformedFrame'],
    ['a JSON array', '[]', 'MalformedFrame'],
    ['a JSON scalar', '4', 'MalformedFrame'],
  ])('refuses %s', (_label, raw, code) => {
    const parsed = parseClientFrame(raw);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe(code);
  });

  it('refuses a frame addressed to another channel before reading any field', () => {
    const parsed = parseClientFrame({ ...envelope, channel: 'someone.else', kind: 'session.hello', body: {} });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe('MalformedFrame');
  });

  it('refuses a kind outside the closed vocabulary and echoes the id', () => {
    const parsed = parseClientFrame({ ...envelope, kind: 'document.execute', body: { command: 'rm -rf /' } });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.code).toBe('UnknownMessageKind');
      expect(parsed.id).toBe('f1');
    }
  });

  it('refuses a protocol version this build does not speak', () => {
    const parsed = parseClientFrame({ ...envelope, protocolVersion: 99, kind: 'session.hello', body: { client: { name: 'p', version: '1' } } });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe('UnsupportedProtocolVersion');
  });

  it('refuses a frame longer than the wire limit without parsing it', () => {
    const parsed = parseClientFrame('x'.repeat(MAX_FRAME_LENGTH + 1));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe('FrameTooLarge');
  });

  it('refuses an over-long text field', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.pair',
      body: { pageKey: 'x'.repeat(MAX_TEXT_LENGTH + 1), pageName: 'Cover', nodes: [] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses more observed nodes than one frame may carry', () => {
    const node = { nodeKey: 'n', kind: 'rectangle', name: 'n', x: 0, y: 0 };
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: Array.from({ length: MAX_OBSERVED_NODES + 1 }, () => node) },
    });
    expect(parsed.ok).toBe(false);
  });

  it.each([
    ['a missing coordinate', { nodeKey: 'n', kind: 'rectangle', name: 'n', x: 0 }],
    ['a non-finite coordinate', { nodeKey: 'n', kind: 'rectangle', name: 'n', x: 0, y: Number.POSITIVE_INFINITY }],
    ['a coordinate that is not a number', { nodeKey: 'n', kind: 'rectangle', name: 'n', x: 0, y: '4' }],
    ['a missing node key', { kind: 'rectangle', name: 'n', x: 0, y: 0 }],
    ['a node that is not an object', 'n1'],
  ])('refuses a node list containing %s', (_label, node) => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [node] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('keeps an empty node name, which is a real name in a design tool', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [{ nodeKey: 'n', kind: 'rectangle', name: '', x: 0, y: 0 }] },
    });
    expect(parsed.ok).toBe(true);
  });

  it('reports the client kind verbatim so the reconciler can name what it cut', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [{ nodeKey: 'n', kind: 'BOOLEAN_OPERATION', name: 'Cut', x: 0, y: 0 }] },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'page.state') {
      expect(parsed.message.body.nodes[0]?.kind).toBe('BOOLEAN_OPERATION');
    }
  });

  it('refuses a write report carrying a rejection reason outside the vocabulary', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.written',
      body: {
        pageKey: 'p',
        observedAt: 1,
        applied: 0,
        rejected: [{ nodeKey: 'n', kind: 'rectangle', name: 'Hero', reason: 'BecauseISaidSo' }],
        nodes: [],
      },
    });
    expect(parsed.ok).toBe(false);
  });
});

describe('parseHostFrame', () => {
  it('round-trips the frames a client acts on', () => {
    const write = hostMessage('page.write', 'h1', {
      pageKey: 'page-1',
      operations: [{ kind: 'move', nodeKey: 'n1', x: 10, y: 20 }],
    });

    expect(parseHostFrame(encodeFrame(write))).toEqual(write);
  });

  it.each([
    ['an operation kind outside the vocabulary', [{ kind: 'delete', nodeKey: 'n1' }]],
    ['an operation with no node', [{ kind: 'move', x: 1, y: 2 }]],
    ['an operation with a non-finite coordinate', [{ kind: 'move', nodeKey: 'n1', x: Number.NaN, y: 2 }]],
    ['an operation that is not an object', ['move n1 to 1,2']],
    ['operations that are not a list', { kind: 'move', nodeKey: 'n1', x: 1, y: 2 }],
  ])('refuses a page write carrying %s', (_label, operations) => {
    // This is the one host body a client acts on by writing into the user's
    // document, and the loopback port could be answered by anything on the
    // machine. Refused whole, never partly applied.
    expect(
      parseHostFrame({ ...envelope, kind: 'page.write', body: { pageKey: 'p', operations } }),
    ).toBeNull();
  });

  it('refuses a page write with no page key', () => {
    expect(parseHostFrame({ ...envelope, kind: 'page.write', body: { operations: [] } })).toBeNull();
  });

  it('refuses a frame addressed to another channel', () => {
    expect(parseHostFrame({ ...envelope, channel: 'somebody.else', kind: 'session.welcome', body: {} })).toBeNull();
  });

  it('refuses a host kind outside the vocabulary', () => {
    expect(parseHostFrame({ ...envelope, kind: 'page.write-anything', body: {} })).toBeNull();
  });
});
