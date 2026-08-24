import { describe, expect, it } from 'vitest';
import {
  createMemorySyncRecordStore,
  CURRENT_SEAT_ORDER_VERSION,
  MAX_RECORD_NODES,
  MAX_RECORD_TEXT_LENGTH,
  pairingRecordKey,
  parseStoredPairing,
  readStoredPairings,
  STORED_PAIRING_VERSION,
  type StoredPairing,
} from '../../src/record';

function record(overrides: Partial<StoredPairing> = {}): StoredPairing {
  return {
    version: STORED_PAIRING_VERSION,
    seatOrderVersion: CURRENT_SEAT_ORDER_VERSION,
    documentId: 'doc-file',
    target: 'figma',
    fileKey: 'client-file',
    fileName: 'Cover',
    fileUrl: null,
    paused: false,
    documentChangedAt: 1_700_000_000_000,
    clientOfSync: { 'sk-2': 'fig-1' },
    documentOfSync: { 'sk-2': 'doc-a' },
    clientPageOfSync: { 'sk-1': 'fig-page-1' },
    documentPageOfSync: { 'sk-1': 'doc-page' },
    nodes: { 'doc-a': { isSynchronized: { figma: true }, syncedAt: 1_700_000_000_000 } },
    ...overrides,
  };
}

describe('pairing record key', () => {
  it('files one pairing per document AND destination', () => {
    // Keying by the document alone would make a second destination need a
    // migration, which is the exact thing `isSynchronized`'s object shape exists
    // to avoid.
    expect(pairingRecordKey('page-1', 'figma')).not.toBe(pairingRecordKey('page-1', 'other'));
    expect(pairingRecordKey('page-1', 'figma')).not.toBe(pairingRecordKey('page-2', 'figma'));
    expect(pairingRecordKey('page-1', 'figma')).toBe(pairingRecordKey('page-1', 'figma'));
  });

  it('cannot be made to collide by a destination that contains the separator', () => {
    // The destination is a name a CLIENT chose. Plain concatenation would let
    // one claim another pairing's record by putting the separator in its name.
    expect(pairingRecordKey('page-1 x', 'figma')).not.toBe(pairingRecordKey('page-1', 'x figma'));
  });
});

describe('stored pairing, read back', () => {
  it('round-trips everything a restart needs', () => {
    expect(parseStoredPairing(JSON.parse(JSON.stringify(record())))).toEqual(record());
  });

  it('marks a record without a seat-order field as legacy', () => {
    const { seatOrderVersion: _missing, ...legacy } = record();

    expect(parseStoredPairing(legacy)?.seatOrderVersion).toBe(1);
  });

  it('keys what each destination holds by the destination, not by a boolean', () => {
    const parsed = parseStoredPairing(
      record({ nodes: { 'doc-a': { isSynchronized: { figma: false }, syncedAt: 5 } } }),
    );

    expect(parsed?.nodes['doc-a']?.isSynchronized).toEqual({ figma: false });
    // The shape takes a second destination without touching anything written.
    const two = parseStoredPairing(
      record({ nodes: { 'doc-a': { isSynchronized: { figma: true, other: false }, syncedAt: 5 } } }),
    );
    expect(two?.nodes['doc-a']?.isSynchronized).toEqual({ figma: true, other: false });
  });

  it('carries no session token, because a document is shared', () => {
    // A workspace document synchronizes to everyone who can open it, so a
    // credential written into one travels with it. Reconnecting costs a fresh
    // pairing code; the pairing itself is what survives.
    expect(JSON.stringify(record())).not.toMatch(/token/i);
  });

  it('carries no operation list, because it is not a replay log', () => {
    expect(Object.keys(record())).not.toContain('operations');
    expect(Object.keys(record())).not.toContain('pending');
    // Nor the baseline: a reconnect re-establishes it with a full page read.
    expect(Object.keys(record())).not.toContain('baseline');
  });

  const refusals: readonly (readonly [string, unknown])[] = [
    ['a value that is not an object', 'nope'],
    ['an array', []],
    ['null', null],
    ['a record from another schema version', { ...record(), version: 99 }],
    ['a missing document binding', { ...record(), documentId: 42 }],
    ['a page mapping whose values are not ids', { ...record(), documentPageOfSync: { 'sk-1': 7 } }],
    ['a missing page mapping', { ...record(), clientPageOfSync: undefined }],
    ['a paused flag that is not a flag', { ...record(), paused: 'yes' }],
    ['a change time that is not finite', { ...record(), documentChangedAt: Number.NaN }],
    ['a mapping whose values are not ids', { ...record(), clientOfSync: { 'sk-1': 7 } }],
    ['a node state with no timestamp', { ...record(), nodes: { 'doc-a': { isSynchronized: {} } } }],
    [
      'a node state whose destination is not a yes or no',
      { ...record(), nodes: { 'doc-a': { isSynchronized: { figma: 'maybe' }, syncedAt: 1 } } },
    ],
    [
      'a name longer than the ceiling',
      { ...record(), fileName: 'x'.repeat(513) },
    ],
  ];

  it.each(refusals)('refuses %s', (_name, value) => {
    expect(parseStoredPairing(value)).toBeNull();
  });

  it('refuses a record naming more nodes than a page may report', () => {
    const nodes: Record<string, { isSynchronized: Record<string, boolean>; syncedAt: number }> = {};
    for (let index = 0; index <= MAX_RECORD_NODES; index += 1) {
      nodes[`doc-${index}`] = { isSynchronized: { figma: true }, syncedAt: 1 };
    }

    expect(parseStoredPairing(record({ nodes }))).toBeNull();
  });
});

describe('reading a store', () => {
  it('skips a record it cannot read rather than refusing to open the document', () => {
    const store = createMemorySyncRecordStore();
    store.write('good', record());
    store.write('written-by-a-future-build', { version: 99, whatever: true });

    const read = readStoredPairings(store);

    expect(read).toHaveLength(1);
    expect(read[0]?.fileKey).toBe('client-file');
  });

  it('forgets exactly the record it is asked about', () => {
    const store = createMemorySyncRecordStore();
    store.write('a', record({ documentId: 'file-a' }));
    store.write('b', record({ documentId: 'file-b' }));

    store.forget('a');

    expect(readStoredPairings(store).map((entry) => entry.documentId)).toEqual(['file-b']);
  });
});

describe('the link a record keeps beside the pairing', () => {
  it('reads a record written before pairings remembered one', () => {
    // Not a repair: a record with no `fileUrl` genuinely knows no link, and
    // reading it that way is exactly true of it. The distinction from the
    // version-1 refusal is the reason this is not a version bump — refusing v1
    // avoided a GUESS about what a file's other pages corresponded to, and there
    // is nothing to guess here.
    const { fileUrl, ...withoutLink } = record();
    void fileUrl;

    expect(parseStoredPairing(withoutLink)).toMatchObject({ fileUrl: null, fileKey: 'client-file' });
  });

  it('keeps a link it was given', () => {
    const stored = parseStoredPairing(record({ fileUrl: 'https://www.figma.com/design/aBcD1234efGH/Site' }));

    expect(stored?.fileUrl).toBe('https://www.figma.com/design/aBcD1234efGH/Site');
  });

  it('drops a link it cannot read rather than losing the whole correspondence', () => {
    // A bad link is decoration on a pairing that is otherwise whole. Refusing
    // the record would throw away every page mapping in it, which is a far worse
    // trade than losing a button — and `storedFileLink` checks it again at the
    // point of use, so nothing downstream depends on this being the only door.
    for (const bad of [42, {}, ['x'], 'x'.repeat(MAX_RECORD_TEXT_LENGTH + 1)]) {
      const stored = parseStoredPairing(record({ fileUrl: bad as unknown as string }));
      expect(stored, String(bad)).not.toBeNull();
      expect(stored?.fileUrl, String(bad)).toBeNull();
    }
  });
});
