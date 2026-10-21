import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import * as Y from 'yjs';
import {
  classifyCanonicalFontAction,
  type CanonicalTextObservation,
} from '../../../harness/teams/canonicalTextChanges.ts';

const sha = (bytes: Uint8Array) =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const nextStateHash = (previous: string, updateHash: string) =>
  `sha256:${createHash('sha256').update(`${previous}\0${updateHash}`).digest('hex')}`;
const pageId = 'page';
const nodeId = 'label';
const options = {
  pageId,
  nodeId,
  text: 'MMWW',
  beforeFontSize: 16,
  afterFontSize: 40,
  actorCount: 2,
  expectedGeometry: { width: 153, height: 48 },
};

/** The body's own first update: one paragraph of 16px text, written by `clientID`. */
function seedBody(clientID: number): Uint8Array {
  const body = new Y.Doc();
  body.clientID = clientID;
  const paragraph = new Y.XmlElement('paragraph');
  const text = new Y.XmlText();
  body.transact(() => {
    body.getXmlFragment('text-doc').insert(0, [paragraph]);
    paragraph.insert(0, [text]);
    text.insert(0, 'MMWW', {
      fontSize: { value: 16, tokenRef: null },
      color: { value: '#000000', tokenRef: null },
    });
  });
  const update = Y.encodeStateAsUpdate(body);
  body.destroy();
  return update;
}

const TEXT_BODY = 'text:body';
const INTEGRATED = Symbol('integrated');

/**
 * The live body text of `node`, kept as the engine's body store keeps it
 * (`@repo/engine` scene/textBodyStore.ts, which this NodeNext workspace cannot
 * import): rebuilt from the carrier, writing as the workspace document's
 * client, and every local body change appended to the carrier inside the
 * workspace transaction that is open.
 */
function bodyText(doc: Y.Doc, node: Y.Map<unknown>): Y.XmlText {
  const carrier = node.get(TEXT_BODY) as Y.Array<Uint8Array>;
  const body = new Y.Doc({ gc: false });
  // Integrate this peer's own logged writes under a client that never writes.
  body.clientID = 0;
  Y.applyUpdate(body, Y.mergeUpdates(carrier.toArray()), INTEGRATED);
  body.clientID = doc.clientID;
  body.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== INTEGRATED) doc.transact(() => carrier.push([update]));
  });
  const fragment = body.getXmlFragment('text-doc');
  return (fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText;
}

/** A body edit is appended to the carrier inside the open workspace transaction. */
function seeded() {
  const doc = new Y.Doc();
  doc.clientID = 1000;
  const pages = doc.getMap<Y.Map<unknown>>('pages');
  const page = new Y.Map<unknown>();
  const nodes = new Y.Map<Y.Map<unknown>>();
  const node = new Y.Map<unknown>();
  const carrier = new Y.Array<Uint8Array>();
  doc.transact(() => {
    pages.set(pageId, page);
    page.set('nodes', nodes);
    nodes.set(nodeId, node);
    node.set('sys:type', 'text');
    node.set('transform:x', 10);
    node.set('transform:y', 20);
    node.set('transform:width', 61);
    node.set('transform:height', 19);
    node.set('transform:basis', { a: 1, b: 0, c: 0, d: 1 });
    node.set('appearance:opacity', 1);
    node.set(TEXT_BODY, carrier);
    carrier.push([seedBody(doc.clientID)]);
  });
  return { doc, node, text: bodyText(doc, node) };
}

function packet(doc: Y.Doc, action: () => void): Uint8Array {
  const updates: Uint8Array[] = [];
  const listener = (bytes: Uint8Array) => updates.push(bytes);
  doc.on('update', listener);
  try {
    doc.transact(action);
  } finally {
    doc.off('update', listener);
  }
  assert.equal(
    updates.length,
    1,
    'fixture action publishes one actual Yjs update',
  );
  return updates[0]!;
}

function observation(
  snapshot: Uint8Array,
  history: CanonicalTextObservation['history'],
  rows: NonNullable<CanonicalTextObservation['diagnostics']>['rows'],
): CanonicalTextObservation {
  return {
    workspaceId: 'workspace',
    generation: 1,
    headSeq: history.length,
    stateHash: history.at(-1)?.stateHash ?? sha(snapshot),
    history,
    snapshotSha256: sha(snapshot),
    byteLength: snapshot.length,
    diagnostics: { snapshot: Buffer.from(snapshot).toString('base64'), rows },
  };
}

function fixture(
  change?: (seed: ReturnType<typeof seeded>) => Uint8Array[],
  includePeerNoop = false,
) {
  const seed = seeded();
  const baseline = Y.encodeStateAsUpdate(seed.doc);
  const before = observation(baseline, [], []);
  const packets = change
    ? change(seed)
    : (() => {
        const semantic = packet(seed.doc, () =>
          seed.text.format(0, 4, { fontSize: { value: 40, tokenRef: null } }),
        );
        const peer = new Y.Doc();
        peer.clientID = 20;
        Y.applyUpdate(peer, baseline);
        Y.applyUpdate(peer, semantic);
        const peerNode = peer
          .getMap<Y.Map<unknown>>('pages')
          .get(pageId)!
          .get('nodes') as Y.Map<Y.Map<unknown>>;
        const writeGeometry = (node: Y.Map<unknown>) => {
          for (const [key, value] of Object.entries({
            x: 10,
            y: 20,
            width: 153,
            height: 48,
            basis: { a: 1, b: 0, c: 0, d: 1 },
          }))
            node.set(`transform:${key}`, value);
        };
        const ownGeometry = packet(seed.doc, () => writeGeometry(seed.node));
        const peerGeometry = packet(peer, () =>
          writeGeometry(peerNode.get(nodeId)!),
        );
        peer.destroy();
        return includePeerNoop
          ? [semantic, ownGeometry, peerGeometry]
          : [semantic, ownGeometry];
      })();
  const replay = new Y.Doc();
  Y.applyUpdate(replay, baseline);
  const history: Array<CanonicalTextObservation['history'][number]> = [];
  const rows: Array<
    NonNullable<CanonicalTextObservation['diagnostics']>['rows'][number]
  > = [];
  let previousStateHash = before.stateHash;
  for (const [index, bytes] of packets.entries()) {
    Y.applyUpdate(replay, bytes);
    const row = {
      serverSeq: index + 1,
      updateId: `update-${index + 1}`,
      updateHash: sha(bytes),
      stateHash: nextStateHash(previousStateHash, sha(bytes)),
    };
    previousStateHash = row.stateHash;
    history.push(row);
    rows.push({ ...row, update: Buffer.from(bytes).toString('base64') });
  }
  const after = observation(Y.encodeStateAsUpdate(replay), history, rows);
  seed.doc.destroy();
  replay.destroy();
  return { before, after };
}

function rejected(
  change: (data: ReturnType<typeof fixture>) => void,
  message: RegExp,
) {
  const data = fixture();
  change(data);
  assert.throws(
    () => classifyCanonicalFontAction(data.before, data.after, options),
    message,
  );
}

test('rejects actual author semantic and geometry followed by a peer no-op', () => {
  const { before, after } = fixture(undefined, true);
  assert.throws(
    () => classifyCanonicalFontAction(before, after, options),
    /exactly one semantic plus one changed author geometry/,
  );
});

test('discovers the exact unique baseline text target and accepts one geometry writer', () => {
  const data = fixture();
  const rows = data.after.diagnostics!.rows.slice(0, 2);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.before.diagnostics!.snapshot, 'base64'));
  for (const row of rows) Y.applyUpdate(doc, Buffer.from(row.update, 'base64'));
  const after = observation(
    Y.encodeStateAsUpdate(doc),
    data.after.history.slice(0, 2),
    rows,
  );
  const { pageId: _page, nodeId: _node, ...discover } = options;
  const result = classifyCanonicalFontAction(data.before, after, discover);
  assert.deepEqual(result.target, { pageId, nodeId });
  assert.equal(result.rows.length, 2);
  doc.destroy();
});

test('rejects either corrupted snapshot and a corrupted row digest', () => {
  rejected(({ before }) => {
    before.snapshotSha256 = sha(new Uint8Array());
  }, /before snapshot digest/);
  rejected(({ after }) => {
    after.snapshotSha256 = sha(new Uint8Array());
  }, /after snapshot digest/);
  rejected(({ after }) => {
    after.diagnostics!.rows[0]!.updateHash = sha(new Uint8Array());
  }, /row digest|history metadata/);
});

test('rejects noncontiguous suffix, repeated update identity, and changed history prefix', () => {
  rejected(({ after }) => {
    after.history[1]!.serverSeq = 8;
  }, /contiguous/);
  rejected(({ after }) => {
    after.history[1]!.updateId = after.history[0]!.updateId;
  }, /unique/);
  const data = fixture();
  const original = data.after.history[0]!;
  const baselineDoc = new Y.Doc();
  Y.applyUpdate(
    baselineDoc,
    Buffer.from(data.before.diagnostics!.snapshot, 'base64'),
  );
  Y.applyUpdate(
    baselineDoc,
    Buffer.from(data.after.diagnostics!.rows[0]!.update, 'base64'),
  );
  const before = observation(
    Y.encodeStateAsUpdate(baselineDoc),
    [original],
    [],
  );
  data.after.history[0] = { ...original, updateId: 'replaced-prefix' };
  assert.throws(
    () =>
      classifyCanonicalFontAction(before, data.after, {
        ...options,
        beforeFontSize: 40,
        afterFontSize: 16,
      }),
    /history prefix/,
  );
  baselineDoc.destroy();
});

test('rejects an extra authored component even when the font change is correct', () => {
  const data = fixture((seed) => [
    packet(seed.doc, () => {
      seed.text.format(0, 4, { fontSize: { value: 40, tokenRef: null } });
      seed.node.set('appearance:opacity', 0.5);
    }),
    packet(seed.doc, () => {
      seed.node.set('transform:width', 153);
      seed.node.set('transform:height', 48);
    }),
  ]);
  assert.throws(
    () => classifyCanonicalFontAction(data.before, data.after, options),
    /semantic.*fragment|semantic.*format/,
  );
});

test('rejects no-op writes to unrelated fields, rather than trusting public-state equality', () => {
  const data = fixture((seed) => [
    packet(seed.doc, () =>
      seed.text.format(0, 4, { fontSize: { value: 40, tokenRef: null } }),
    ),
    packet(seed.doc, () => {
      seed.node.set('transform:width', 153);
      seed.node.set('transform:height', 48);
      seed.node.set('appearance:opacity', 1);
    }),
  ]);
  assert.throws(
    () => classifyCanonicalFontAction(data.before, data.after, options),
    /geometry.*keys/,
  );
});

test('rejects repeated geometry publication by the same writer', () => {
  const data = fixture((seed) => [
    packet(seed.doc, () =>
      seed.text.format(0, 4, { fontSize: { value: 40, tokenRef: null } }),
    ),
    packet(seed.doc, () => {
      seed.node.set('transform:width', 153);
      seed.node.set('transform:height', 48);
    }),
    packet(seed.doc, () => seed.node.set('transform:width', 153)),
  ]);
  assert.throws(
    () => classifyCanonicalFontAction(data.before, data.after, options),
    /exactly one semantic plus one changed author geometry/,
  );
});

test('rejects wrong font size and another mark', () => {
  for (const edit of [
    (text: Y.XmlText) =>
      text.format(0, 4, { fontSize: { value: 39, tokenRef: null } }),
    (text: Y.XmlText) =>
      text.format(0, 4, {
        fontSize: { value: 40, tokenRef: null },
        color: { value: '#ff0000', tokenRef: null },
      }),
  ]) {
    const data = fixture((seed) => [
      packet(seed.doc, () => edit(seed.text)),
      packet(seed.doc, () => {
        seed.node.set('transform:width', 153);
        seed.node.set('transform:height', 48);
      }),
    ]);
    assert.throws(
      () => classifyCanonicalFontAction(data.before, data.after, options),
      /semantic.*format|font-only/,
    );
  }
});

test('rejects text content edits that no longer match the exact fixture target', () => {
  const data = fixture((seed) => [
    packet(seed.doc, () => {
      seed.text.format(0, 4, { fontSize: { value: 40, tokenRef: null } });
      seed.text.insert(4, 'X');
    }),
    packet(seed.doc, () => {
      seed.node.set('transform:width', 153);
      seed.node.set('transform:height', 48);
    }),
  ]);
  assert.throws(
    () => classifyCanonicalFontAction(data.before, data.after, options),
    /requires exactly one baseline text target/,
  );
});

test('rejects geometry movement and mismatched measured endpoint', () => {
  const data = fixture((seed) => [
    packet(seed.doc, () =>
      seed.text.format(0, 4, { fontSize: { value: 40, tokenRef: null } }),
    ),
    packet(seed.doc, () => {
      seed.node.set('transform:x', 11);
      seed.node.set('transform:width', 153);
      seed.node.set('transform:height', 48);
    }),
  ]);
  assert.throws(
    () => classifyCanonicalFontAction(data.before, data.after, options),
    /geometry.*width\/height/,
  );
  const valid = fixture();
  assert.throws(
    () =>
      classifyCanonicalFontAction(valid.before, valid.after, {
        ...options,
        expectedGeometry: { width: 154, height: 48 },
      }),
    /geometry endpoint/,
  );
});

test('requires both final public state and state vector to match the verified after snapshot', () => {
  rejected(({ after }) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(after.diagnostics!.snapshot, 'base64'));
    doc.getMap('meta').set('unrelated', true);
    const snapshot = Y.encodeStateAsUpdate(doc);
    after.diagnostics!.snapshot = Buffer.from(snapshot).toString('base64');
    after.snapshotSha256 = sha(snapshot);
    after.byteLength = snapshot.length;
    doc.destroy();
  }, /replay public state/);
  rejected(({ after }) => {
    const doc = new Y.Doc();
    doc.clientID = 7;
    Y.applyUpdate(doc, Buffer.from(after.diagnostics!.snapshot, 'base64'));
    doc.getMap('meta').set('temporary', true);
    doc.getMap('meta').delete('temporary');
    const snapshot = Y.encodeStateAsUpdate(doc);
    after.diagnostics!.snapshot = Buffer.from(snapshot).toString('base64');
    after.snapshotSha256 = sha(snapshot);
    after.byteLength = snapshot.length;
    doc.destroy();
  }, /replay state vector/);
});

test('rejects peer geometry before author geometry even when public endpoints agree', () => {
  const data = fixture(undefined, true);
  const replay = new Y.Doc();
  Y.applyUpdate(
    replay,
    Buffer.from(data.before.diagnostics!.snapshot, 'base64'),
  );
  const order = [0, 2, 1];
  const rows: NonNullable<CanonicalTextObservation['diagnostics']>['rows'] = [];
  const history: CanonicalTextObservation['history'] = [];
  let previousStateHash = data.before.stateHash;
  for (const [index, sourceIndex] of order.entries()) {
    const source = data.after.diagnostics!.rows[sourceIndex]!;
    Y.applyUpdate(replay, Buffer.from(source.update, 'base64'));
    const row = { ...source, serverSeq: index + 1 };
    rows.push(row);
    previousStateHash = nextStateHash(previousStateHash, row.updateHash);
    history.push({ ...row, stateHash: previousStateHash });
  }
  const after = observation(Y.encodeStateAsUpdate(replay), history, rows);
  assert.throws(
    () => classifyCanonicalFontAction(data.before, after, options),
    /exactly one semantic plus one changed author geometry/,
  );
  replay.destroy();
});

test('rejects missing diagnostics, incomplete suffix, wrong identity and stale last history hash', () => {
  rejected(({ before }) => {
    before.diagnostics = undefined;
  }, /requires authenticated/);
  rejected(({ after }) => {
    after.diagnostics!.rows.pop();
  }, /exactly cover/);
  rejected(({ after }) => {
    after.workspaceId = 'other';
  }, /identity/);
  rejected(({ after }) => {
    after.generation++;
  }, /identity/);
  rejected(({ after }) => {
    after.headSeq++;
  }, /head\/history/);
  rejected(({ after }) => {
    after.stateHash = sha(new Uint8Array());
  }, /last history/);
  rejected(({ before }) => {
    before.byteLength++;
  }, /snapshot byte length/);
});

test('rejects a third writer even with only two geometry rows', () => {
  const data = fixture((seed) => {
    const semantic = packet(seed.doc, () =>
      seed.text.format(0, 4, { fontSize: { value: 40, tokenRef: null } }),
    );
    const geometryUpdates = [20, 30].map((client) => {
      const peer = new Y.Doc();
      peer.clientID = client;
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(seed.doc));
      const node = (
        peer.getMap<Y.Map<unknown>>('pages').get(pageId)!.get('nodes') as Y.Map<
          Y.Map<unknown>
        >
      ).get(nodeId)!;
      const update = packet(peer, () => {
        node.set('transform:width', 153);
        node.set('transform:height', 48);
      });
      peer.destroy();
      return update;
    });
    return [semantic, ...geometryUpdates];
  });
  assert.throws(
    () => classifyCanonicalFontAction(data.before, data.after, options),
    /exactly one semantic plus one changed author geometry/,
  );
});

test('rejects a corrupted intermediate suffix state hash despite a valid final head hash', () => {
  rejected(({ after }) => {
    after.history[0]!.stateHash = sha(new Uint8Array());
  }, /suffix state hash chain/);
});

test('accepts only changed author geometry for font growth and Undo with two participants', () => {
  const growth = fixture();
  const result = classifyCanonicalFontAction(
    growth.before,
    growth.after,
    options,
  );
  assert.deepEqual(
    result.rows.map(({ kind }) => kind),
    ['semantic', 'derived'],
  );
  assert.equal(result.semanticClientId, 1000);
  assert.deepEqual(result.geometryClientIds, [1000]);
  assert.equal(JSON.stringify(result).includes('base64'), false);
  const doc = new Y.Doc();
  Y.applyUpdate(
    doc,
    Buffer.from(growth.before.diagnostics!.snapshot, 'base64'),
  );
  doc.clientID = 1000;
  const node = (
    doc.getMap<Y.Map<unknown>>('pages').get(pageId)!.get('nodes') as Y.Map<
      Y.Map<unknown>
    >
  ).get(nodeId)!;
  const text = bodyText(doc, node);
  const undoManager = new Y.UndoManager(text);
  const peer = new Y.Doc();
  peer.clientID = 20;
  Y.applyUpdate(
    peer,
    Buffer.from(growth.before.diagnostics!.snapshot, 'base64'),
  );
  peer.getMap('pages');
  let peerLocalPublications = 0;
  const observePeerUpdate = (
    _update: Uint8Array,
    _origin: unknown,
    _doc: Y.Doc,
    transaction: Y.Transaction,
  ) => {
    if (transaction.local) peerLocalPublications++;
  };
  peer.on('update', observePeerUpdate);
  const assertPeerConverged = () => {
    assert.deepEqual(peer.toJSON(), doc.toJSON());
    assert.deepEqual(
      Y.decodeStateVector(Y.encodeStateVector(peer)),
      Y.decodeStateVector(Y.encodeStateVector(doc)),
    );
    assert.equal(
      peerLocalPublications,
      0,
      'receiving peer publishes no local repair update',
    );
  };
  try {
    const growthUpdates = [
      packet(doc, () =>
        text.format(0, 4, { fontSize: { value: 40, tokenRef: null } }),
      ),
      packet(doc, () => {
        node.set('transform:width', 153);
        node.set('transform:height', 48);
      }),
    ];
    for (const update of growthUpdates) Y.applyUpdate(peer, update);
    assertPeerConverged();
    let growthStateHash = growth.before.stateHash;
    const growthHistory = growthUpdates.map((update, index) => {
      const updateHash = sha(update);
      growthStateHash = nextStateHash(growthStateHash, updateHash);
      return {
        serverSeq: index + 1,
        updateId: `growth-${index}`,
        updateHash,
        stateHash: growthStateHash,
      };
    });
    const beforeUndo = observation(
      Y.encodeStateAsUpdate(doc),
      growthHistory,
      [],
    );
    const updates = [
      packet(doc, () => {
        undoManager.undo();
      }),
      packet(doc, () => {
        node.set('transform:width', 61);
        node.set('transform:height', 19);
      }),
    ];
    for (const update of updates) Y.applyUpdate(peer, update);
    assertPeerConverged();
    let stateHash = beforeUndo.stateHash;
    const history = [...beforeUndo.history];
    const rows = updates.map((update, index) => {
      const updateHash = sha(update);
      stateHash = nextStateHash(stateHash, updateHash);
      const row = {
        serverSeq: history.length + 1,
        updateId: `undo-${index}`,
        updateHash,
        stateHash,
      };
      history.push(row);
      return { ...row, update: Buffer.from(update).toString('base64') };
    });
    const after = observation(Y.encodeStateAsUpdate(doc), history, rows);
    const undo = classifyCanonicalFontAction(beforeUndo, after, {
      ...options,
      beforeFontSize: 40,
      afterFontSize: 16,
      expectedGeometry: { width: 61, height: 19 },
    });
    assert.deepEqual(undo.geometryClientIds, [undo.semanticClientId]);
    assert.deepEqual(
      undo.rows.map(({ kind }) => kind),
      ['semantic', 'derived'],
    );
  } finally {
    peer.off('update', observePeerUpdate);
    undoManager.destroy();
    peer.destroy();
    doc.destroy();
  }
});

test('rejects changed peer geometry as the only geometry writer or before the semantic row', () => {
  for (const peerFirst of [false, true]) {
    const data = fixture((seed) => {
      const semantic = packet(seed.doc, () =>
        seed.text.format(0, 4, { fontSize: { value: 40, tokenRef: null } }),
      );
      const peer = new Y.Doc();
      peer.clientID = 20;
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(seed.doc));
      const node = (
        peer.getMap<Y.Map<unknown>>('pages').get(pageId)!.get('nodes') as Y.Map<
          Y.Map<unknown>
        >
      ).get(nodeId)!;
      const geometry = packet(peer, () => {
        node.set('transform:width', 153);
        node.set('transform:height', 48);
      });
      peer.destroy();
      return peerFirst ? [geometry, semantic] : [semantic, geometry];
    });
    assert.throws(
      () => classifyCanonicalFontAction(data.before, data.after, options),
      /geometry writer must match|geometry precedes/,
    );
  }
});

test('keeps actual participant and bounded diagnostic validation', () => {
  const data = fixture();
  for (const actorCount of [0, 3, 1.5]) {
    assert.throws(
      () =>
        classifyCanonicalFontAction(data.before, data.after, {
          ...options,
          actorCount,
        }),
      /actor bound/,
    );
  }
  rejected(({ before }) => {
    before.diagnostics!.snapshot = 'A'.repeat(
      4 * Math.ceil((2 * 1024 * 1024) / 3) + 4,
    );
  }, /exceeds byte bound/);
  rejected(({ after }) => {
    after.diagnostics!.rows.push(after.diagnostics!.rows[0]!);
  }, /exactly cover/);
});

test('rejects a body update appended by one writer but authored by another', () => {
  const data = fixture((seed) => {
    const carrier = seed.node.get(TEXT_BODY) as Y.Array<Uint8Array>;
    const foreign = new Y.Doc();
    foreign.clientID = 77;
    Y.applyUpdate(foreign, Y.mergeUpdates(carrier.toArray()));
    const known = Y.encodeStateVector(foreign);
    const text = (
      foreign.getXmlFragment('text-doc').get(0) as Y.XmlElement
    ).get(0) as Y.XmlText;
    text.format(0, 4, { fontSize: { value: 40, tokenRef: null } });
    const entry = Y.encodeStateAsUpdate(foreign, known);
    foreign.destroy();
    return [
      packet(seed.doc, () => carrier.push([entry])),
      packet(seed.doc, () => {
        seed.node.set('transform:width', 153);
        seed.node.set('transform:height', 48);
      }),
    ];
  });
  assert.throws(
    () => classifyCanonicalFontAction(data.before, data.after, options),
    /not format-only by the row writer/,
  );
});

test('refuses a legacy nested text:doc target, whose first edit is a storage conversion', () => {
  const doc = new Y.Doc();
  doc.clientID = 1000;
  const node = new Y.Map<unknown>();
  const text = new Y.XmlText();
  doc.transact(() => {
    const page = new Y.Map<unknown>();
    const nodes = new Y.Map<Y.Map<unknown>>();
    doc.getMap<Y.Map<unknown>>('pages').set(pageId, page);
    page.set('nodes', nodes);
    nodes.set(nodeId, node);
    node.set('sys:type', 'text');
    const fragment = new Y.XmlFragment();
    node.set('text:doc', fragment);
    const paragraph = new Y.XmlElement('paragraph');
    fragment.insert(0, [paragraph]);
    paragraph.insert(0, [text]);
    text.insert(0, 'MMWW', { fontSize: { value: 16, tokenRef: null } });
  });
  const baseline = Y.encodeStateAsUpdate(doc);
  const before = observation(baseline, [], []);
  const updates = [
    packet(doc, () =>
      text.format(0, 4, { fontSize: { value: 40, tokenRef: null } }),
    ),
    packet(doc, () => {
      node.set('transform:width', 153);
      node.set('transform:height', 48);
    }),
  ];
  let stateHash = before.stateHash;
  const rows = updates.map((update, index) => {
    const updateHash = sha(update);
    stateHash = nextStateHash(stateHash, updateHash);
    return {
      serverSeq: index + 1,
      updateId: `legacy-${index}`,
      updateHash,
      stateHash,
      update: Buffer.from(update).toString('base64'),
    };
  });
  const after = observation(
    Y.encodeStateAsUpdate(doc),
    rows.map(({ update: _update, ...row }) => row),
    rows,
  );
  doc.destroy();
  assert.throws(
    () => classifyCanonicalFontAction(before, after, options),
    /not a text:body carrier/,
  );
});
