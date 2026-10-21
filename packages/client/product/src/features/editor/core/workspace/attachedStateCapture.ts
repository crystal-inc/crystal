import * as Y from 'yjs';

/**
 * What a document held when the realtime client attached to it, kept so that
 * the part of it the server turns out to lack can be uploaded once the
 * server's state vector arrives.
 *
 * Capturing used to be `Y.encodeStateAsUpdate(doc)`: a full encode of the
 * document (2.4 s and a second 142 MB copy for a 100k-node file) whose bytes
 * are almost never needed, because a warm document normally holds nothing the
 * server lacks. The capture is instead the attach-time state vector plus the
 * attach-time delete set — both cheap — and the structs the server lacks are
 * encoded from the live document only when they are asked for, bounded above
 * by that state vector. A struct never leaves the store, so every clock below
 * the attach state vector is still there to encode; the bound keeps what was
 * written after attach (which the client uploads as its own updates) out.
 *
 * Owner: the realtime client, for one attachment. Validity: until its diff is
 * acknowledged or found empty. Capacity: one state vector and one delete set.
 */
export type AttachedStateCapture =
  | {
      readonly kind: 'bounded';
      readonly doc: Y.Doc;
      readonly stateVector: ReadonlyMap<number, number>;
      /** The V1 delete-set section, exactly as a full encode would end. */
      readonly deleteSet: Uint8Array;
    }
  /** A store with pending structs keeps the full encode it always had. */
  | { readonly kind: 'encoded'; readonly update: Uint8Array };

export function captureAttachedState(doc: Y.Doc): AttachedStateCapture {
  const encoded = (): AttachedStateCapture => ({
    kind: 'encoded',
    update: Y.encodeStateAsUpdate(doc),
  });
  // Pending structs or deletes are merged into an encode, not into the store.
  if (doc.store.pendingStructs !== null || doc.store.pendingDs !== null)
    return encoded();
  const stateVector = Y.encodeStateVector(doc);
  // Encoded against its own state vector, the document writes no structs —
  // one zero byte — and then its whole delete set.
  const deletesOnly = Y.encodeStateAsUpdate(doc, stateVector);
  if (deletesOnly[0] !== 0) return encoded();
  return {
    kind: 'bounded',
    doc,
    stateVector: Y.decodeStateVector(stateVector),
    deleteSet: deletesOnly.slice(1),
  };
}

/**
 * The captured state minus what a peer at `encodedTargetStateVector` already
 * has: byte-for-byte `Y.encodeStateAsUpdate(<attach-time doc>, target)` while
 * the captured range is untouched, and the same state as diffing the attach-time
 * full encode (whose bytes may set a parentSub info bit Yjs never reads once an
 * origin is present). Edits made since attach can only change how a captured
 * struct is spelled — deleted content, a struct merged with a later one (cut
 * back at the attach clock) — never which ids it covers.
 */
export function encodeAttachedStateMissingFrom(
  capture: AttachedStateCapture,
  encodedTargetStateVector: Uint8Array,
): Uint8Array {
  if (capture.kind === 'encoded')
    return Y.diffUpdate(capture.update, encodedTargetStateVector);
  const target = Y.decodeStateVector(encodedTargetStateVector);
  const sections: Uint8Array[] = [];
  // Higher client ids first, as Yjs writes them.
  const clients = [...capture.stateVector.entries()].sort(
    ([left], [right]) => right - left,
  );
  for (const [client, attachClock] of clients) {
    const structs = capture.doc.store.clients.get(client);
    if (!structs || structs.length === 0) continue;
    const from = Math.max(target.get(client) ?? 0, structs[0]!.id.clock);
    if (attachClock <= from) continue;
    const encoder = new Y.UpdateEncoderV1();
    let written = 0;
    for (
      let index = Y.findIndexSS(structs, from);
      index < structs.length && structs[index]!.id.clock < attachClock;
      index += 1
    ) {
      const struct = structs[index]!;
      const offset = written === 0 ? from - struct.id.clock : 0;
      truncated(struct, attachClock).write(encoder, offset);
      written += 1;
    }
    sections.push(
      varUint(written),
      varUint(client),
      varUint(from),
      encoder.toUint8Array(),
    );
  }
  return concat([varUint(sections.length / 4), ...sections, capture.deleteSet]);
}

/** The part of `struct` below `clock`, written as Yjs writes a split's left half. */
function truncated(struct: Y.Item | Y.GC, clock: number): Y.Item | Y.GC {
  const keep = clock - struct.id.clock;
  if (keep >= struct.length) return struct;
  if (struct instanceof Y.GC) return new Y.GC(struct.id, keep);
  const content = struct.content.copy();
  content.splice(keep);
  return new Y.Item(
    struct.id,
    null,
    struct.origin,
    null,
    struct.rightOrigin,
    struct.parent,
    struct.parentSub,
    content,
  );
}

/** lib0's unsigned varint: seven bits per byte, low first. */
function varUint(value: number): Uint8Array {
  const bytes: number[] = [];
  let rest = value;
  while (rest > 0x7f) {
    bytes.push(0x80 | (rest & 0x7f));
    rest = Math.floor(rest / 128);
  }
  bytes.push(rest);
  return Uint8Array.from(bytes);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(
    parts.reduce((sum, part) => sum + part.byteLength, 0),
  );
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}
