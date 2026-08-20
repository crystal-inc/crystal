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
  MAX_OBSERVED_PAGES,
  MAX_PROPERTY_DEPTH,
  MAX_PROPERTY_MEMBERS,
  MAX_TEXT_LENGTH,
  MAX_UNREADABLE_VALUES,
} from '../../src/protocol';
import {
  parseClientFrame,
  parseFilePageOperations,
  parseHostFrame,
  parsePageOperations,
} from '../../src/protocol/parse';

const envelope = { channel: LOCAL_API_CHANNEL, protocolVersion: LOCAL_API_PROTOCOL_VERSION, id: 'f1' };

const PAGE = 'page-1';
const page = (pageKey = PAGE, name = 'Cover', index = 0) => ({ pageKey, name, index });

const node = (nodeKey = 'n1') => ({
  nodeKey,
  pageKey: PAGE,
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
    const pair = clientMessage('file.pair', 'f2', {
      fileKey: 'file-1',
      fileName: 'Cover',
      adopt: 'client',
      pages: [page()],
      nodes: [node()],
      dropped: [],
      unreadable: [],
    });
    const state = clientMessage('file.state', 'f3', {
      fileKey: 'file-1',
      pages: [page()],
      observedAt: 1234,
      phase: 'settle',
      nodes: [node()],
      dropped: [],
      unreadable: [
        {
          nodeKey: 'n1',
          kind: 'FRAME',
          name: 'Frame 1',
          property: 'blendMode',
          detail: 'figma blend mode "LINEAR_BURN" has no neutral reading',
        },
      ],
    });
    const written = clientMessage('file.written', 'f4', {
      fileKey: 'file-1',
      pages: [page()],
      observedAt: 2345,
      applied: 1,
      created: [{ ref: 'sk-7', nodeKey: 'n9' }],
      createdPages: [{ ref: 'sk-1', pageKey: 'page-9' }],
      rejected: [{ nodeKey: 'n2', kind: 'rect', name: 'Gone', reason: 'UnmappedNode', detail: 'no such node' }],
      rejectedPages: [
        { pageKey: 'sk-4', name: 'Explorations', reason: 'PageLimitReached', detail: 'this file is capped at 3 pages' },
      ],
      nodes: [node()],
      dropped: [{ nodeKey: 'n3', kind: 'GROUP', name: 'Layers', reason: 'UnsupportedNodeKind', detail: 'no neutral kind' }],
      unreadable: [],
    });

    const status = clientMessage('session.status', 'f5', { fileKey: 'file-1' });
    const returning = clientMessage('session.reconnect', 'f6', {
      fileKey: 'file-1',
      pages: [page()],
      nodes: [node()],
      dropped: [],
      unreadable: [],
    });

    for (const message of [hello, status, returning, pair, state, written]) {
      const parsed = parseClientFrame(encodeFrame(message));
      expect(parsed.ok, `${message.kind} round-trips`).toBe(true);
      if (parsed.ok) expect(parsed.message).toEqual(message);
    }
  });

  it('carries a structured property through unchanged', () => {
    const fills = [{ type: 'solid', color: '#ff0000', opacity: 1 }];
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [{ ...node(), properties: { fills } }], dropped: [] },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'file.state') {
      expect(parsed.message.body.nodes[0]?.properties.fills).toEqual(fills);
    }
  });

  it('reads a value the client could not carry on an element that did', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.state',
      body: {
        fileKey: 'f',
        pages: [page()],
        observedAt: 1,
        nodes: [node()],
        dropped: [],
        unreadable: [
          {
            nodeKey: 'n1',
            kind: 'FRAME',
            name: 'Frame 1',
            property: 'blendMode',
            detail: 'figma blend mode "LINEAR_BURN" has no neutral reading',
          },
        ],
      },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'file.state') {
      expect(parsed.message.body.unreadable).toEqual([
        {
          nodeKey: 'n1',
          kind: 'FRAME',
          name: 'Frame 1',
          property: 'blendMode',
          detail: 'figma blend mode "LINEAR_BURN" has no neutral reading',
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
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [node()], dropped: [] },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'file.state') expect(parsed.message.body.unreadable).toEqual([]);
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
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [node()], dropped: [], unreadable },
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
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [node()], dropped: [], unreadable },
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
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [node()], dropped: [], unreadable },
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
      kind: 'file.pair',
      body: { fileKey: 'f', fileName: 'Cover', pages: [page()], nodes: [] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses an adoption mode outside the closed set', () => {
    // `dropped` is supplied, so the MODE is the only thing wrong with this
    // frame. Without it the refusal came from the missing list and this case
    // passed whatever the adoption check did — which is exactly how the
    // prototype-chain hole below survived beside it.
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.pair',
      body: { fileKey: 'f', fileName: 'Cover', adopt: 'whoever', pages: [page()], nodes: [], dropped: [] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('accepts every mode in that set, and merge among them', () => {
    for (const adopt of ['merge', 'client', 'document']) {
      const parsed = parseClientFrame({
        ...envelope,
        kind: 'file.pair',
        body: { fileKey: 'f', fileName: 'Cover', adopt, pages: [page()], nodes: [], dropped: [] },
      });
      expect(parsed.ok).toBe(true);
      if (parsed.ok && parsed.message.kind === 'file.pair') expect(parsed.message.body.adopt).toBe(adopt);
    }
  });

  it('refuses a mode borrowed from the PROTOTYPE CHAIN of the closed set', () => {
    // `'constructor' in PAGE_ADOPTIONS` is `true`, and so is `toString`,
    // `valueOf` and `__proto__` — every closed set in this file used to be
    // checked with `in`. A value from a hostile local page passing a vocabulary
    // check is bad everywhere; here it is the value that decides whether a
    // document's content is DELETED, since the reconciler reads the mode.
    for (const adopt of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'isPrototypeOf']) {
      const parsed = parseClientFrame({
        ...envelope,
        kind: 'file.pair',
        body: { fileKey: 'f', fileName: 'Cover', adopt, pages: [page()], nodes: [], dropped: [] },
      });
      expect(parsed.ok).toBe(false);
    }
  });

  it('refuses a write PHASE and an operation KIND borrowed the same way', () => {
    // The same hole, at two more of the eight sites it was at. A phase that is
    // neither live nor settle decides whether a change is committed to somebody
    // else's undo history.
    expect(
      parseClientFrame({
        ...envelope,
        kind: 'file.state',
        body: { fileKey: 'f', observedAt: 1, phase: 'constructor', pages: [page()], nodes: [], dropped: [] },
      }).ok,
    ).toBe(false);
    expect(parsePageOperations([{ kind: 'constructor', nodeKey: 'n' }])).toBeNull();
    expect(parseFilePageOperations([{ kind: 'valueOf', pageKey: 'p' }])).toBeNull();
  });

  it('refuses a HOST frame whose kind is borrowed the same way', () => {
    // The client's own parser, which is the half a client is defended by.
    expect(
      parseHostFrame({ ...envelope, kind: 'constructor', body: {} }),
    ).toBeNull();
  });

  it('refuses a frame longer than the wire limit without parsing it', () => {
    const parsed = parseClientFrame('x'.repeat(MAX_FRAME_LENGTH + 1));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe('FrameTooLarge');
  });

  it('refuses an over-long text field', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.pair',
      body: { fileKey: 'x'.repeat(MAX_TEXT_LENGTH + 1), fileName: 'Cover', adopt: 'client', pages: [page()], nodes: [] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses more observed nodes than one frame may carry', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: Array.from({ length: MAX_OBSERVED_NODES + 1 }, () => node()) },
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
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [entry] },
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
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [{ ...node(), properties }] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses a property value nested past the depth limit', () => {
    let deep: unknown = 1;
    for (let level = 0; level <= MAX_PROPERTY_DEPTH + 1; level += 1) deep = [deep];
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [{ ...node(), properties: { fills: deep } }] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses a property value with more members than one value may hold', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.state',
      body: {
        fileKey: 'f',
        pages: [page()],
        observedAt: 1,
        nodes: [{ ...node(), properties: { fills: Array.from({ length: MAX_PROPERTY_MEMBERS + 1 }, () => 1) } }],
      },
    });
    expect(parsed.ok).toBe(false);
  });

  it('keeps a JSON null inside a property, which is a real value', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [{ ...node(), properties: { fills: [{ color: null }] } }], dropped: [] },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'file.state') {
      expect(parsed.message.body.nodes[0]?.properties.fills).toEqual([{ color: null }]);
    }
  });

  it('keeps an empty node name, which is a real name in a design tool', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [{ ...node(), properties: { name: '' } }], dropped: [] },
    });
    expect(parsed.ok).toBe(true);
  });

  it('reports the client kind verbatim so the reconciler can name what it cut', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [{ ...node(), kind: 'BOOLEAN_OPERATION' }], dropped: [] },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'file.state') {
      expect(parsed.message.body.nodes[0]?.kind).toBe('BOOLEAN_OPERATION');
    }
  });

  it('refuses a write report carrying a rejection reason outside the vocabulary', () => {
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.written',
      body: {
        fileKey: 'f',
        pages: [page()],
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
      kind: 'file.written',
      body: {
        fileKey: 'f',
        pages: [page()],
        observedAt: 1,
        applied: 0,
        created: [{ ref: 'sk-1' }],
        createdPages: [],
        rejected: [],
        rejectedPages: [],
        nodes: [],
      },
    });
    expect(parsed.ok).toBe(false);
  });
});

describe('parseHostFrame', () => {
  it('round-trips every operation a client acts on', () => {
    const write = hostMessage('file.write', 'h1', {
      fileKey: 'file-1',
      phase: 'settle',
      pages: [
        { kind: 'create-page', ref: 'sk-9', name: 'Drafts', after: null },
        { kind: 'rename-page', pageKey: PAGE, name: 'Landing' },
        { kind: 'move-page', pageKey: PAGE, after: 'sk-9' },
        { kind: 'delete-page', pageKey: 'page-old' },
      ],
      operations: [
        { kind: 'create', ref: 'sk-1', nodeKind: 'rect', pageKey: PAGE, parentKey: null, after: null, componentKey: null, properties: { x: 1, name: 'New' } },
        { kind: 'place', nodeKey: 'n1', pageKey: PAGE, parentKey: 'sk-1', after: null },
        { kind: 'update', nodeKey: 'n1', properties: { fills: [{ type: 'solid' }] } },
        { kind: 'delete', nodeKey: 'n2' },
      ],
    });

    expect(parseHostFrame(encodeFrame(write))).toEqual(write);
  });

  it.each([
    ['an operation kind outside the vocabulary', [{ kind: 'execute', nodeKey: 'n1' }]],
    ['a create with no kind', [{ kind: 'create', ref: 'r', pageKey: 'p', parentKey: null, after: null, properties: {} }]],
    ['a create with no ref', [{ kind: 'create', nodeKind: 'rect', pageKey: 'p', parentKey: null, after: null, properties: {} }]],
    ['a create with no page', [{ kind: 'create', ref: 'r', nodeKind: 'rect', parentKey: null, after: null, componentKey: null, properties: {} }]],
    ['a create with no anchor field', [{ kind: 'create', ref: 'r', nodeKind: 'rect', pageKey: 'p', parentKey: null, properties: {} }]],
    ['a place with no parent field', [{ kind: 'place', nodeKey: 'n1', pageKey: 'p', after: null }]],
    ['a place with no page', [{ kind: 'place', nodeKey: 'n1', parentKey: null, after: null }]],
    ['a place with an anchor that is not a key', [{ kind: 'place', nodeKey: 'n1', pageKey: 'p', parentKey: null, after: 7 }]],
    ['an update with a property outside the table', [{ kind: 'update', nodeKey: 'n1', properties: { evil: 1 } }]],
    ['a delete with no node', [{ kind: 'delete' }]],
    ['an operation that is not an object', ['move n1 to 1,2']],
    ['operations that are not a list', { kind: 'delete', nodeKey: 'n1' }],
  ])('refuses a page write carrying %s', (_label, operations) => {
    // This is the one host body a client acts on by writing into the user's
    // document, and the loopback port could be answered by anything on the
    // machine. Refused whole, never partly applied.
    expect(
      parseHostFrame({ ...envelope, kind: 'file.write', body: { fileKey: 'f', pages: [], operations } }),
    ).toBeNull();
  });

  it('refuses a file write with no file key', () => {
    expect(parseHostFrame({ ...envelope, kind: 'file.write', body: { pages: [], operations: [] } })).toBeNull();
  });

  it.each([
    ['a page operation kind outside the vocabulary', [{ kind: 'archive-page', pageKey: 'p' }]],
    ['a create-page with no ref', [{ kind: 'create-page', name: 'New', after: null }]],
    ['a create-page with no anchor field', [{ kind: 'create-page', ref: 'r', name: 'New' }]],
    ['a rename-page with no name', [{ kind: 'rename-page', pageKey: 'p' }]],
    ['a delete-page with no page', [{ kind: 'delete-page' }]],
    ['a move-page with an anchor that is not a key', [{ kind: 'move-page', pageKey: 'p', after: 7 }]],
    ['page operations that are not a list', { kind: 'delete-page', pageKey: 'p' }],
  ])('refuses a file write carrying %s', (_label, pages) => {
    expect(
      parseHostFrame({ ...envelope, kind: 'file.write', body: { fileKey: 'f', pages, operations: [] } }),
    ).toBeNull();
  });

  it('refuses a frame addressed to another channel', () => {
    expect(parseHostFrame({ ...envelope, channel: 'somebody.else', kind: 'session.welcome', body: {} })).toBeNull();
  });

  it('refuses a host kind outside the vocabulary', () => {
    expect(parseHostFrame({ ...envelope, kind: 'file.write-anything', body: {} })).toBeNull();
  });
});

describe('a page is content, and the parser treats it like any other', () => {
  const fileState = (pages: unknown) => ({
    ...envelope,
    kind: 'file.state',
    body: { fileKey: 'f', pages, observedAt: 1, nodes: [], dropped: [] },
  });

  it('refuses a page with no key, no name field, or a fractional position', () => {
    expect(parseClientFrame(fileState([{ name: 'Cover', index: 0 }])).ok).toBe(false);
    expect(parseClientFrame(fileState([{ pageKey: 'p', index: 0 }])).ok).toBe(false);
    expect(parseClientFrame(fileState([{ pageKey: 'p', name: 'Cover', index: 0.5 }])).ok).toBe(false);
    expect(parseClientFrame(fileState([{ pageKey: 'p', name: 'Cover', index: -1 }])).ok).toBe(false);
  });

  it('accepts a page whose name is empty, because a name may be', () => {
    const parsed = parseClientFrame(fileState([{ pageKey: 'p', name: '', index: 0 }]));
    expect(parsed.ok).toBe(true);
  });

  it('refuses more pages than the ceiling, and refuses the frame whole', () => {
    const over = Array.from({ length: MAX_OBSERVED_PAGES + 1 }, (_, index) => page(`p${index}`, 'Page', index));
    expect(parseClientFrame(fileState(over)).ok).toBe(false);
  });

  it('refuses a node that does not say which page it is on', () => {
    const orphan = { nodeKey: 'n1', kind: 'rect', parentKey: null, index: 0, properties: {} };
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.state',
      body: { fileKey: 'f', pages: [page()], observedAt: 1, nodes: [orphan], dropped: [] },
    });
    expect(parsed.ok).toBe(false);
  });

  it('refuses a page rejection whose reason is outside the closed set', () => {
    const written = (rejectedPages: unknown) => ({
      ...envelope,
      kind: 'file.written',
      body: {
        fileKey: 'f',
        pages: [page()],
        observedAt: 1,
        applied: 0,
        created: [],
        createdPages: [],
        rejected: [],
        rejectedPages,
        nodes: [],
        dropped: [],
      },
    });

    expect(parseClientFrame(written([{ pageKey: 'p', name: 'X', reason: 'Whatever', detail: 'no' }])).ok).toBe(false);
    expect(parseClientFrame(written([{ pageKey: 'p', name: 'X', reason: 'PageLimitReached' }])).ok).toBe(false);
    expect(
      parseClientFrame(written([{ pageKey: 'p', name: 'X', reason: 'WriteRefused', detail: 'locked' }])).ok,
    ).toBe(true);
  });
});

describe('the frames a client sends before it is paired', () => {
  it('reads a status ask that names a file and nothing else', () => {
    const parsed = parseClientFrame({ ...envelope, kind: 'session.status', body: { fileKey: 'file-1' } });

    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.message.body).toEqual({ fileKey: 'file-1' });
  });

  it('refuses a status ask with no file to ask about', () => {
    const parsed = parseClientFrame({ ...envelope, kind: 'session.status', body: {} });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe('MalformedFrame');
  });

  it('cannot be made to carry an adoption, however it is written', () => {
    // The whole safety of answering a reconnect without a person having chosen
    // anything rests on this: the body has no field to ask for a rebuild, so a
    // forged, replayed or mistaken reconnect cannot cause one. The parser drops
    // it rather than passing it through, so nothing downstream has to remember.
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'session.reconnect',
      body: { fileKey: 'file-1', adopt: 'document', pages: [page()], nodes: [node()], dropped: [] },
    });

    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.message.body).not.toHaveProperty('adopt');
  });

  it('holds a reconnect to the same bounds as a pairing', () => {
    for (const body of [
      { fileKey: '', pages: [page()], nodes: [node()], dropped: [] },
      { fileKey: 'file-1', pages: [page()], nodes: [{ ...node(), index: -1 }], dropped: [] },
      { fileKey: 'file-1', pages: [{ ...page(), index: 1.5 }], nodes: [], dropped: [] },
      { fileKey: 'file-1', pages: [page()], nodes: [node()], dropped: [{ nodeKey: 'n1' }] },
      { fileKey: 'file-1', pages: [page()], nodes: [node()] },
    ]) {
      expect(parseClientFrame({ ...envelope, kind: 'session.reconnect', body }).ok, JSON.stringify(body)).toBe(false);
    }
  });
});

describe('the link a pairing remembers', () => {
  const pairBody = (fileUrl?: unknown) => ({
    fileKey: 'file-1',
    fileName: 'Cover',
    adopt: 'client',
    pages: [page()],
    nodes: [node()],
    dropped: [],
    ...(fileUrl === undefined ? {} : { fileUrl }),
  });

  it('carries a link a client sent, verbatim, for the record to judge', () => {
    // This parser decides the string is BOUNDED. Whether it is safe to open is
    // `parseFileLink`'s question, and answering it in two places is how the two
    // answers come to differ.
    const parsed = parseClientFrame({
      ...envelope,
      kind: 'file.pair',
      body: pairBody('https://www.figma.com/design/aBcD1234efGH/Site'),
    });

    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'file.pair') {
      expect(parsed.message.body.fileUrl).toBe('https://www.figma.com/design/aBcD1234efGH/Site');
    }
  });

  it('accepts a client that names no link at all', () => {
    // A true statement about several hosts rather than a relaxation: Figma hands
    // a plugin its file key only under `enablePrivatePluginApi`.
    const parsed = parseClientFrame({ ...envelope, kind: 'file.pair', body: pairBody() });

    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.message.kind === 'file.pair') expect(parsed.message.body.fileUrl).toBeUndefined();
  });

  it('refuses a link that is present and malformed', () => {
    for (const bad of ['', 42, null, {}, ['https://www.figma.com/design/aBcD1234efGH'], 'x'.repeat(MAX_CONTENT_LENGTH + 1)]) {
      expect(parseClientFrame({ ...envelope, kind: 'file.pair', body: pairBody(bad) }).ok, String(bad)).toBe(false);
    }
  });
});
