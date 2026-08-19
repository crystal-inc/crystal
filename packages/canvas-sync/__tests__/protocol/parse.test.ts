import { describe, expect, it } from 'vitest';
import {
  clientMessage,
  encodeFrame,
  hostMessage,
  LOCAL_API_CHANNEL,
  LOCAL_API_PROTOCOL_VERSION,
  MAX_CONTENT_LENGTH,
  MAX_FRAME_LENGTH,
  MAX_OBSERVED_NODES,
  MAX_PROPERTY_DEPTH,
  MAX_PROPERTY_MEMBERS,
  MAX_TEXT_LENGTH,
  MAX_UNREADABLE_VALUES,
} from '../../src/protocol';
import { parseClientFrame, parseHostFrame } from '../../src/protocol/parse';

const envelope = { channel: LOCAL_API_CHANNEL, protocolVersion: LOCAL_API_PROTOCOL_VERSION, id: 'f1' };

const node = (nodeKey = 'n1') => ({
  nodeKey,
  kind: 'rect',
  parentKey: null,
  index: 0,
  properties: { name: 'Hero', x: 1, y: 2 },
});

describe('parseClientFrame', () => {
  it('round-trips every message the vocabulary contains', () => {
    const hello = clientMessage('session.hello', 'f1', {
      client: { name: 'probe', version: '1.0.0', capabilityHost: 'figma' },
    });
    const pair = clientMessage('page.pair', 'f2', {
      pageKey: 'page-1',
      pageName: 'Cover',
      adopt: 'client',
      nodes: [node()],
      dropped: [],
      unreadable: [],
    });
    const state = clientMessage('page.state', 'f3', {
      pageKey: 'page-1',
      observedAt: 1234,
      nodes: [node()],
      dropped: [],
      unreadable: [
        {
          nodeKey: 'n1',
          kind: 'FRAME',
          name: 'Frame 1',
          property: 'blendMode',
          detail: 'figma blend mode "PASS_THROUGH" has no neutral reading',
        },
      ],
    });
    const written = clientMessage('page.written', 'f4', {
      pageKey: 'page-1',
      observedAt: 2345,
      applied: 1,
      created: [{ ref: 'sk-7', nodeKey: 'n9' }],
      rejected: [{ nodeKey: 'n2', kind: 'rect', name: 'Gone', reason: 'UnmappedNode', detail: 'no such node' }],
      nodes: [node()],
      dropped: [{ nodeKey: 'n3', kind: 'GROUP', name: 'Layers', reason: 'UnsupportedNodeKind', detail: 'no neutral kind' }],
      unreadable: [],
    });

    for (const message of [hello, pair, state, written]) {
      const parsed = parseClientFrame(encodeFrame(message));
      expect(parsed.ok, `${message.kind} round-trips`).toBe(true);
      if (parsed.ok) expect(parsed.message).toEqual(message);
    }
  });

  it('carries a structured property through unchanged', () => {
    const fills = [{ type: 'solid', color: '#ff0000', opacity: 1 }];
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [{ ...node(), properties: { fills } }], dropped: [] },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'page.state') {
      expect(parsed.message.body.nodes[0]?.properties.fills).toEqual(fills);
    }
  });

  it('reads a value the client could not carry on an element that did', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: {
        pageKey: 'p',
        observedAt: 1,
        nodes: [node()],
        dropped: [],
        unreadable: [
          {
            nodeKey: 'n1',
            kind: 'FRAME',
            name: 'Frame 1',
            property: 'blendMode',
            detail: 'figma blend mode "PASS_THROUGH" has no neutral reading',
          },
        ],
      },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'page.state') {
      expect(parsed.message.body.unreadable).toEqual([
        {
          nodeKey: 'n1',
          kind: 'FRAME',
          name: 'Frame 1',
          property: 'blendMode',
          detail: 'figma blend mode "PASS_THROUGH" has no neutral reading',
        },
      ]);
    }
  });

  it('reads a client that says nothing about unreadable values as having none', () => {
    // A client built before the field existed dropped those elements whole and
    // reported them in `dropped`, so "absent" is TRUE of it rather than
    // tolerated — which is what lets an already-installed plugin keep working
    // without a protocol bump.
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [node()], dropped: [] },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'page.state') expect(parsed.message.body.unreadable).toEqual([]);
  });

  it('accepts more refused values than there are nodes, because one node can refuse several', () => {
    // Counted against the NODE bound, a page nobody would call large refuses the
    // whole frame and the pairing fails. A frame can lose its fills, its blend
    // mode and its strokes at once.
    const unreadable = Array.from({ length: MAX_OBSERVED_NODES + 1 }, (_, at) => ({
      nodeKey: `n${at}`,
      kind: 'FRAME',
      name: `Frame ${at}`,
      property: 'blendMode',
      detail: 'no neutral reading',
    }));
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [node()], dropped: [], unreadable },
    });

    expect(parsed.ok).toBe(true);
  });

  it('still refuses an unreadable list past its own bound', () => {
    const unreadable = Array.from({ length: MAX_UNREADABLE_VALUES + 1 }, (_, at) => ({
      nodeKey: `n${at}`,
      kind: 'FRAME',
      name: '',
      property: 'blendMode',
      detail: 'no neutral reading',
    }));
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [node()], dropped: [], unreadable },
    });

    expect(parsed.ok).toBe(false);
  });

  it.each([
    ['not an array', 'blend'],
    ['not records', ['blendMode']],
    ['missing the property name', [{ nodeKey: 'n1', kind: 'FRAME', name: 'Frame 1', detail: 'no reading' }]],
    ['missing the element', [{ kind: 'FRAME', name: 'Frame 1', property: 'blendMode', detail: 'no reading' }]],
  ])('refuses an unreadable list that is %s', (_label, unreadable) => {
    // Absent means none; PRESENT and malformed is refused like every other
    // field, because the frame is untrusted input either way.
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [node()], dropped: [], unreadable },
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe('MalformedFrame');
  });

  it('accepts an already-decoded value as well as the wire string', () => {
    const message = clientMessage('session.hello', 'f1', {
      client: { name: 'probe', version: '1.0.0', capabilityHost: 'figma' },
    });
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
    const parsed = parseClientFrame({
      ...envelope,
      protocolVersion: 99,
      kind: 'session.hello',
      body: { client: { name: 'p', version: '1', capabilityHost: 'figma' } },
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe('UnsupportedProtocolVersion');
  });

  it('refuses a hello that does not say which host profile the client is', () => {
    // The boundary is the registry's answer for BOTH ends of the pairing, so a
    // client that will not name its end cannot be given one.
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'session.hello',
      body: { client: { name: 'p', version: '1' } },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses a pairing that does not say which side wins', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.pair',
      body: { pageKey: 'p', pageName: 'Cover', nodes: [] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses an adoption side outside the closed pair', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.pair',
      body: { pageKey: 'p', pageName: 'Cover', adopt: 'whoever', nodes: [] },
    });
    expect(parsed.ok).toBe(false);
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
      body: { pageKey: 'x'.repeat(MAX_TEXT_LENGTH + 1), pageName: 'Cover', adopt: 'client', nodes: [] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses more observed nodes than one frame may carry', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: Array.from({ length: MAX_OBSERVED_NODES + 1 }, () => node()) },
    });
    expect(parsed.ok).toBe(false);
  });

  it.each([
    ['a missing parent field', { nodeKey: 'n', kind: 'rect', index: 0, properties: {} }],
    ['a parent that is not a key', { nodeKey: 'n', kind: 'rect', parentKey: 7, index: 0, properties: {} }],
    ['a fractional index', { nodeKey: 'n', kind: 'rect', parentKey: null, index: 0.5, properties: {} }],
    ['a negative index', { nodeKey: 'n', kind: 'rect', parentKey: null, index: -1, properties: {} }],
    ['a missing node key', { kind: 'rect', parentKey: null, index: 0, properties: {} }],
    ['no property bag at all', { nodeKey: 'n', kind: 'rect', parentKey: null, index: 0 }],
    ['a node that is not an object', 'n1'],
  ])('refuses a node list containing %s', (_label, entry) => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [entry] },
    });
    expect(parsed.ok).toBe(false);
  });

  it.each([
    ['a property outside the table', { somethingElse: 1 }],
    ['a non-finite number', { x: Number.POSITIVE_INFINITY }],
    ['a value that is not JSON', { x: () => 1 }],
    ['text longer than a document', { characters: 'x'.repeat(MAX_CONTENT_LENGTH + 1) }],
  ])('refuses a property bag containing %s', (_label, properties) => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [{ ...node(), properties }] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses a property value nested past the depth limit', () => {
    let deep: unknown = 1;
    for (let level = 0; level <= MAX_PROPERTY_DEPTH + 1; level += 1) deep = [deep];
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [{ ...node(), properties: { fills: deep } }] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses a property value with more members than one value may hold', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: {
        pageKey: 'p',
        observedAt: 1,
        nodes: [{ ...node(), properties: { fills: Array.from({ length: MAX_PROPERTY_MEMBERS + 1 }, () => 1) } }],
      },
    });
    expect(parsed.ok).toBe(false);
  });

  it('keeps a JSON null inside a property, which is a real value', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [{ ...node(), properties: { fills: [{ color: null }] } }], dropped: [] },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'page.state') {
      expect(parsed.message.body.nodes[0]?.properties.fills).toEqual([{ color: null }]);
    }
  });

  it('keeps an empty node name, which is a real name in a design tool', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [{ ...node(), properties: { name: '' } }], dropped: [] },
    });
    expect(parsed.ok).toBe(true);
  });

  it('reports the client kind verbatim so the reconciler can name what it cut', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.state',
      body: { pageKey: 'p', observedAt: 1, nodes: [{ ...node(), kind: 'BOOLEAN_OPERATION' }], dropped: [] },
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
        created: [],
        rejected: [{ nodeKey: 'n', kind: 'rect', name: 'Hero', reason: 'BecauseISaidSo', detail: '' }],
        nodes: [],
      },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses a write report whose created list is malformed', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'page.written',
      body: { pageKey: 'p', observedAt: 1, applied: 0, created: [{ ref: 'sk-1' }], rejected: [], nodes: [] },
    });
    expect(parsed.ok).toBe(false);
  });
});

describe('parseHostFrame', () => {
  it('round-trips every operation a client acts on', () => {
    const write = hostMessage('page.write', 'h1', {
      pageKey: 'page-1',
      operations: [
        { kind: 'create', ref: 'sk-1', nodeKind: 'rect', parentKey: null, after: null, componentKey: null, properties: { x: 1, name: 'New' } },
        { kind: 'place', nodeKey: 'n1', parentKey: 'sk-1', after: null },
        { kind: 'update', nodeKey: 'n1', properties: { fills: [{ type: 'solid' }] } },
        { kind: 'delete', nodeKey: 'n2' },
      ],
    });

    expect(parseHostFrame(encodeFrame(write))).toEqual(write);
  });

  it.each([
    ['an operation kind outside the vocabulary', [{ kind: 'execute', nodeKey: 'n1' }]],
    ['a create with no kind', [{ kind: 'create', ref: 'r', parentKey: null, after: null, properties: {} }]],
    ['a create with no ref', [{ kind: 'create', nodeKind: 'rect', parentKey: null, after: null, properties: {} }]],
    ['a create with no anchor field', [{ kind: 'create', ref: 'r', nodeKind: 'rect', parentKey: null, properties: {} }]],
    ['a place with no parent field', [{ kind: 'place', nodeKey: 'n1', after: null }]],
    ['a place with an anchor that is not a key', [{ kind: 'place', nodeKey: 'n1', parentKey: null, after: 7 }]],
    ['an update with a property outside the table', [{ kind: 'update', nodeKey: 'n1', properties: { evil: 1 } }]],
    ['a delete with no node', [{ kind: 'delete' }]],
    ['an operation that is not an object', ['move n1 to 1,2']],
    ['operations that are not a list', { kind: 'delete', nodeKey: 'n1' }],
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
