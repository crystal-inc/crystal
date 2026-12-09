import { describe, expect, it } from 'vitest';
import {
  HostedAgentDocumentProjectionSchema,
  HostedAgentDocumentRequestSchema,
  HostedDocumentRequestSchema,
  HostedExternalDocumentRequestSchema,
} from '../src/agent/hosted-document';

const request = {
  action: 'prepare-write',
  documentId: 'document-1',
  turnId: 'turn-1',
  commandId: 'command-1',
  expected: {
    generation: 1,
    serverSequence: 0,
    stateHash: `sha256:${'0'.repeat(64)}`,
  },
  patch: [{ op: 'remove', id: 'card' }],
  label: 'Agent: variants',
};

describe('hosted document frame scope', () => {
  it('accepts a multi-frame scope for preparation and immediate writes', () => {
    for (const action of ['prepare-write', 'write']) {
      const input = { ...request, action, scopeRootIds: ['a', 'b'] };
      expect(HostedAgentDocumentRequestSchema.parse(input)).toEqual(input);
    }
  });

  it.each(
    [[], [''], [42], ['a', 'a'], ['x'.repeat(513)], null].map((value) => [
      value,
    ]),
  )('rejects invalid scope lists %#', (scopeRootIds) => {
    expect(
      HostedAgentDocumentRequestSchema.safeParse({ ...request, scopeRootIds })
        .success,
    ).toBe(false);
  });

  it('rejects singular and plural scope fields together', () => {
    expect(
      HostedAgentDocumentRequestSchema.safeParse({
        ...request,
        scopeRootId: 'a',
        scopeRootIds: ['a'],
      }).success,
    ).toBe(false);
  });

  it('accepts resolved node negotiation only when explicitly enabled', () => {
    for (const action of ['prepare-write', 'write']) {
      expect(
        HostedAgentDocumentRequestSchema.parse({
          ...request,
          action,
          includeResolvedNodes: true,
        }),
      ).toMatchObject({ includeResolvedNodes: true });
      expect(
        HostedAgentDocumentRequestSchema.safeParse({
          ...request,
          action,
          includeResolvedNodes: false,
        }).success,
      ).toBe(false);
    }
  });
});

describe('hosted document named token-set scope', () => {
  it.each(['prepare-write', 'write'])(
    'retains grants during %s, including token-only scopes',
    (action) => {
      for (const scope of [
        { scopeRootId: 'frame' },
        { scopeRootIds: ['a', 'b'] },
        { scopeRootIds: [] },
      ]) {
        const input = {
          ...request,
          action,
          ...scope,
          scopeTokenSets: [
            { id: 'brand' },
            { id: 'colors', allowChanges: false },
          ],
        };
        expect(HostedAgentDocumentRequestSchema.parse(input)).toEqual(input);
      }
    },
  );

  it('rejects grants without explicit frame scope', () => {
    expect(
      HostedAgentDocumentRequestSchema.safeParse({
        ...request,
        scopeTokenSets: [{ id: 'brand' }],
      }).success,
    ).toBe(false);
  });

  it.each(
    [
      [],
      null,
      'brand',
      [{}],
      [{ id: '' }],
      [{ id: 'x'.repeat(513) }],
      [{ id: 42 }],
      [{ id: 'brand', allowChanges: 1 }],
      [{ id: 'brand', extra: true }],
      [{ id: 'brand' }, { id: 'brand', allowChanges: true }],
      Array.from({ length: 65 }, (_, i) => ({ id: String(i) })),
    ].map((value) => [value]),
  )('rejects malformed grants %#', (scopeTokenSets) => {
    expect(
      HostedAgentDocumentRequestSchema.safeParse({
        ...request,
        scopeRootId: 'frame',
        scopeTokenSets,
      }).success,
    ).toBe(false);
  });
});

describe('hosted external MCP ownership', () => {
  const externalOwner = { source: 'mcp', externalOwnerId: 'connection-1' };
  const { turnId: _turn, ...external } = request;
  it('keeps the shipped agent-only boundary separate from external ownership', () => {
    expect(
      HostedAgentDocumentRequestSchema.safeParse({ ...external, externalOwner })
        .success,
    ).toBe(false);
  });
  it.each(['prepare-write', 'write', 'find-write'])(
    'accepts externally owned %s without an agent turn',
    (action) => {
      const input =
        action === 'find-write'
          ? {
              action,
              documentId: request.documentId,
              commandId: request.commandId,
              externalOwner,
            }
          : { ...external, action, externalOwner };
      expect(HostedExternalDocumentRequestSchema.parse(input)).toEqual(input);
      expect(HostedDocumentRequestSchema.parse(input)).toEqual(input);
      expect(
        HostedExternalDocumentRequestSchema.safeParse({
          ...input,
          turnId: 'invented-turn',
        }).success,
      ).toBe(false);
    },
  );
  it.each([
    {},
    { source: 'agent', externalOwnerId: 'x' },
    { source: 'mcp', externalOwnerId: '' },
    { source: 'mcp', externalOwnerId: 'x', turnId: 'x' },
  ])('refuses malformed external ownership %#', (externalOwner) => {
    expect(
      HostedExternalDocumentRequestSchema.safeParse({
        ...external,
        externalOwner,
      }).success,
    ).toBe(false);
  });
  it('does not admit external owners to agent Undo', () => {
    expect(
      HostedExternalDocumentRequestSchema.safeParse({
        action: 'undo',
        documentId: request.documentId,
        externalOwner,
      }).success,
    ).toBe(false);
    expect(
      HostedExternalDocumentRequestSchema.safeParse({ ...external }).success,
    ).toBe(false);
  });
});

describe('hosted agent document projection programs', () => {
  const base = {
    version: 1,
    baseFontSize: 16,
    tokenSets: [],
    themeGroups: [],
    pages: [],
    nodes: [],
    childOrder: [],
  };
  const glow = {
    id: 'glow',
    name: 'Glow',
    role: 'fill',
    source: 'half4 main(float2 p) { return half4(1); }',
    inputs: [],
  };

  it('round-trips programs and leaves a projection without them untouched', () => {
    const withPrograms = { ...base, programs: [['glow', glow]] };
    expect(HostedAgentDocumentProjectionSchema.parse(withPrograms)).toEqual(
      withPrograms,
    );
    const parsed = HostedAgentDocumentProjectionSchema.parse(base);
    expect(parsed).toEqual(base);
    expect(JSON.stringify(parsed)).toBe(JSON.stringify(base));
  });

  it('refuses a definition that does not validate, and a key that is not its id', () => {
    expect(
      HostedAgentDocumentProjectionSchema.safeParse({
        ...base,
        programs: [['glow', { ...glow, role: 'sky' }]],
      }).success,
    ).toBe(false);
    expect(
      HostedAgentDocumentProjectionSchema.safeParse({
        ...base,
        programs: [['glow', { id: 'glow' }]],
      }).success,
    ).toBe(false);
    expect(
      HostedAgentDocumentProjectionSchema.safeParse({
        ...base,
        programs: [['other', glow]],
      }).success,
    ).toBe(false);
  });
});
