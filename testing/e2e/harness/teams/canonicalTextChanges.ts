import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import * as Y from 'yjs';

interface HistoryRow {
  serverSeq: number;
  updateId: string | null;
  updateHash: string;
  stateHash: string;
}
interface DiagnosticRow {
  serverSeq: number;
  updateId: string | null;
  updateHash: string;
  update: string;
}

/** Bytes come only from the authenticated canonical observer, never a live client model. */
export interface CanonicalTextObservation {
  workspaceId: string;
  generation: number;
  headSeq: number;
  stateHash: string;
  history: HistoryRow[];
  snapshotSha256: string;
  byteLength: number;
  diagnostics?: { snapshot: string; rows: DiagnosticRow[] };
}

export interface CanonicalFontActionOptions {
  readonly pageId?: string;
  readonly nodeId?: string;
  readonly text: string;
  readonly beforeFontSize: number;
  readonly afterFontSize: number;
  /** Actual writable participants in this isolated fixture, including the author. */
  readonly actorCount: number;
  /** Endpoint read from the actual settled geometry UI; omitted when collecting evidence. */
  readonly expectedGeometry?: {
    readonly width: number;
    readonly height: number;
  };
}

export interface CanonicalFontActionEvidence {
  readonly target: { readonly pageId: string; readonly nodeId: string };
  readonly beforeHead: number;
  readonly afterHead: number;
  readonly beforeSnapshotDigest: string;
  readonly afterSnapshotDigest: string;
  readonly semanticClientId: number;
  readonly geometryClientIds: readonly number[];
  readonly before: {
    readonly fontSize: number;
    readonly geometry: { readonly width: number; readonly height: number };
  };
  readonly after: {
    readonly fontSize: number;
    readonly geometry: { readonly width: number; readonly height: number };
  };
  readonly rows: readonly {
    readonly serverSeq: number;
    readonly updateId: string;
    readonly updateHash: string;
    readonly clientId: number;
    readonly kind: 'semantic' | 'derived';
    readonly changedKeys: readonly string[];
  }[];
}

// The canonical workspace schema defines each top-level root as a Y.Map.
// Binding every known root is necessary: bare hydrated AbstractTypes omit JSON values.
const ROOTS = [
  'meta',
  'pages',
  'pageGroups',
  'tokenSets',
  'tokens',
  'themes',
  'themeGroups',
  'activeThemes',
  'tokenSetStatuses',
  'editingSessions',
  'images',
  'fonts',
  'fontBodies',
  'pluginData',
  'candidateCommits',
  'designAgentCommits',
];
// A text node's body is a Y.Doc of its own (root fragment `text-doc`), carried
// in the node map under `text:body` as the ordered log of that body's Yjs
// updates (`@repo/engine/scene` TEXT_BODY / TEXT_BODY_FRAGMENT). The engine
// cannot be imported here: this workspace type-checks under NodeNext, which
// the engine's sources do not satisfy. A pre-carrier node nests its body
// under `text:doc`.
const TEXT_BODY = 'text:body';
const TEXT_BODY_FRAGMENT = 'text-doc';
const LEGACY_TEXT_DOC = 'text:doc';
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 16;
const GEOMETRY_KEYS = new Set([
  'transform:x',
  'transform:y',
  'transform:width',
  'transform:height',
  'transform:basis',
]);
const SIZE_KEYS = new Set(['transform:width', 'transform:height']);
const sha = (bytes: Uint8Array) =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
// Twin of the server document-state-hash.ts op-log chain, including the NUL.
const nextStateHash = (previous: string, updateHash: string) =>
  `sha256:${createHash('sha256').update(`${previous}\0${updateHash}`).digest('hex')}`;
function requireProof(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Canonical font action: ${message}`);
}
function bytes(encoded: string, label: string): Uint8Array {
  requireProof(
    typeof encoded === 'string' &&
      encoded.length <= 4 * Math.ceil(MAX_BYTES / 3),
    `${label} exceeds byte bound`,
  );
  const value = Buffer.from(encoded, 'base64');
  requireProof(
    value.length <= MAX_BYTES && value.toString('base64') === encoded,
    `${label} is invalid bounded base64`,
  );
  return value;
}
function snapshot(value: CanonicalTextObservation, label: string): Uint8Array {
  requireProof(
    value.diagnostics,
    `${label} requires authenticated diagnostic snapshot bytes`,
  );
  const decoded = bytes(value.diagnostics.snapshot, `${label} snapshot`);
  requireProof(
    decoded.length === value.byteLength,
    `${label} snapshot byte length`,
  );
  requireProof(
    sha(decoded) === value.snapshotSha256,
    `${label} snapshot digest`,
  );
  return decoded;
}
function hydrated(snapshotBytes: Uint8Array): Y.Doc {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, snapshotBytes);
    for (const name of doc.share.keys())
      requireProof(ROOTS.includes(name), `unknown canonical root ${name}`);
    for (const name of ROOTS) doc.getMap(name);
    return doc;
  } catch (error) {
    doc.destroy();
    throw error;
  }
}
function validHistory(value: CanonicalTextObservation): void {
  requireProof(
    /^sha256:[a-f0-9]{64}$/.test(value.stateHash),
    'head state hash format',
  );
  requireProof(
    Number.isSafeInteger(value.headSeq) &&
      value.headSeq >= 0 &&
      value.history.length === value.headSeq,
    'head/history length',
  );
  const ids = new Set<string>();
  for (const [index, row] of value.history.entries()) {
    requireProof(row.serverSeq === index + 1, 'history is not contiguous');
    if (row.updateId !== null) {
      requireProof(
        row.updateId.length > 0 && !ids.has(row.updateId),
        'history update IDs must be unique',
      );
      ids.add(row.updateId);
    }
  }
  if (value.history.length)
    requireProof(
      value.history.at(-1)!.stateHash === value.stateHash,
      'last history state hash disagrees with head',
    );
}

type ChangedYType =
  Y.Transaction['changed'] extends Map<infer SharedType, Set<string | null>>
    ? SharedType
    : never;

type XmlValue =
  | {
      kind: 'text';
      runs: { insert: string; attributes: Record<string, unknown> }[];
    }
  | {
      kind: 'element';
      name: string;
      attributes: Record<string, unknown>;
      children: XmlValue[];
    }
  | { kind: 'fragment'; children: XmlValue[] };
function xmlValue(type: Y.XmlFragment | Y.XmlElement | Y.XmlText): XmlValue {
  if (type instanceof Y.XmlText) {
    return {
      kind: 'text',
      runs: type
        .toDelta()
        .map(
          (run: { insert: unknown; attributes?: Record<string, unknown> }) => {
            requireProof(
              typeof run.insert === 'string',
              'text fragment contains an embedded value',
            );
            return {
              insert: run.insert,
              attributes: structuredClone(run.attributes ?? {}),
            };
          },
        ),
    };
  }
  const children = type.toArray().map((child) => {
    requireProof(
      child instanceof Y.XmlText || child instanceof Y.XmlElement,
      'unexpected text fragment child',
    );
    return xmlValue(child);
  });
  return type instanceof Y.XmlElement
    ? {
        kind: 'element',
        name: type.nodeName,
        attributes: structuredClone(type.getAttributes()),
        children,
      }
    : { kind: 'fragment', children };
}
function fontOnly(value: XmlValue, before: number, after: number): XmlValue {
  if (value.kind !== 'text')
    return {
      ...value,
      children: value.children.map((child) => fontOnly(child, before, after)),
    };
  return {
    kind: 'text',
    runs: value.runs.map((run) => {
      const font = run.attributes.fontSize;
      requireProof(
        font !== null &&
          typeof font === 'object' &&
          'value' in font &&
          font.value === before &&
          'tokenRef' in font &&
          font.tokenRef === null,
        'baseline font mark must have the expected value and no binding',
      );
      return {
        insert: run.insert,
        attributes: { ...run.attributes, fontSize: { ...font, value: after } },
      };
    }),
  };
}
function plainText(type: Y.XmlFragment | Y.XmlElement | Y.XmlText): string {
  return type instanceof Y.XmlText
    ? type
        .toDelta()
        .map((run: { insert: unknown }) => String(run.insert))
        .join('')
    : type
        .toArray()
        .map((child) =>
          child instanceof Y.XmlText || child instanceof Y.XmlElement
            ? plainText(child)
            : '',
        )
        .join('');
}
type TextBodyCarrier = Y.Array<Uint8Array>;
/** A body rebuilt from its carrier's entries, as every peer rebuilds it. */
interface TextBody {
  readonly doc: Y.Doc;
  readonly fragment: Y.XmlFragment;
}
function bodyOf(carrier: TextBodyCarrier): TextBody {
  const entries = carrier.toArray();
  requireProof(
    entries.every((entry) => entry instanceof Uint8Array),
    'text body carrier holds a non-update entry',
  );
  const doc = new Y.Doc({ gc: false });
  if (entries.length > 0) Y.applyUpdate(doc, Y.mergeUpdates(entries));
  return { doc, fragment: doc.getXmlFragment(TEXT_BODY_FRAGMENT) };
}
/**
 * The unique text node whose body reads `options.text`. Every body built
 * while searching is destroyed except the selected one, which the caller owns.
 */
function target(doc: Y.Doc, options: CanonicalFontActionOptions) {
  const found: {
    pageId: string;
    nodeId: string;
    node: Y.Map<unknown>;
    carrier: TextBodyCarrier;
    body: TextBody;
    fragment: Y.XmlFragment;
  }[] = [];
  for (const [pageId, page] of doc.getMap<Y.Map<unknown>>('pages')) {
    if (options.pageId !== undefined && options.pageId !== pageId) continue;
    const nodes = page.get('nodes');
    requireProof(nodes instanceof Y.Map, 'page nodes are not a canonical map');
    for (const [nodeId, node] of nodes) {
      if (options.nodeId !== undefined && options.nodeId !== nodeId) continue;
      requireProof(node instanceof Y.Map, 'node is not a canonical map');
      const carrier = node.get(TEXT_BODY);
      if (!(carrier instanceof Y.Array)) {
        // A legacy nested body is converted by its first edit, which is a
        // storage migration rather than the font action this proves.
        const legacy = node.get(LEGACY_TEXT_DOC);
        requireProof(
          !(
            legacy instanceof Y.XmlFragment &&
            plainText(legacy) === options.text
          ),
          'baseline text target body is not a text:body carrier',
        );
        continue;
      }
      const body = bodyOf(carrier as TextBodyCarrier);
      if (plainText(body.fragment) === options.text)
        found.push({
          pageId,
          nodeId,
          node,
          carrier: carrier as TextBodyCarrier,
          body,
          fragment: body.fragment,
        });
      else body.doc.destroy();
    }
  }
  if (found.length !== 1) for (const { body } of found) body.doc.destroy();
  requireProof(found.length === 1, 'requires exactly one baseline text target');
  return found[0]!;
}
function geometry(node: Y.Map<unknown>) {
  const width = node.get('transform:width');
  const height = node.get('transform:height');
  requireProof(
    typeof width === 'number' &&
      Number.isFinite(width) &&
      width > 0 &&
      typeof height === 'number' &&
      Number.isFinite(height) &&
      height > 0,
    'requires finite positive text geometry',
  );
  return { width, height };
}
/** The body updates a row appended to a carrier, when that is all it wrote. */
function appendedBodyEntries(
  decoded: ReturnType<typeof Y.decodeUpdate>,
): Uint8Array[] | null {
  if (decoded.structs.length === 0) return null;
  const entries: Uint8Array[] = [];
  for (const struct of decoded.structs) {
    if (
      !(struct instanceof Y.Item) ||
      !(struct.content instanceof Y.ContentBinary)
    )
      return null;
    entries.push(struct.content.content);
  }
  return entries;
}
/** Does a body update only format existing text, written by `clientId`? */
function formatOnlyBodyEntry(entry: Uint8Array, clientId: number): boolean {
  const { structs } = Y.decodeUpdate(entry);
  return (
    structs.length > 0 &&
    structs.every(
      (struct) =>
        struct.id.client === clientId &&
        struct instanceof Y.Item &&
        struct.content instanceof Y.ContentFormat,
    )
  );
}
function publicChanges(
  before: unknown,
  after: unknown,
  path: readonly string[] = [],
): string[][] {
  if (isDeepStrictEqual(before, after)) return [];
  if (
    before &&
    after &&
    typeof before === 'object' &&
    typeof after === 'object' &&
    !Array.isArray(before) &&
    !Array.isArray(after) &&
    !(before instanceof Uint8Array) &&
    !(after instanceof Uint8Array)
  ) {
    const a = before as Record<string, unknown>,
      b = after as Record<string, unknown>;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) =>
      publicChanges(a[key], b[key], [...path, key]),
    );
  }
  return [[...path]];
}

/**
 * Classify this isolated two-view font action, not an arbitrary update stream.
 * Exactly one semantic row and one changed geometry row must come from the
 * same actual Yjs writer, regardless of the number of fixture participants.
 * The helper does not mutate a live document or retain/log raw packet bytes.
 */
export function classifyCanonicalFontAction(
  before: CanonicalTextObservation,
  after: CanonicalTextObservation,
  options: CanonicalFontActionOptions,
): CanonicalFontActionEvidence {
  requireProof(
    Number.isInteger(options.actorCount) &&
      options.actorCount >= 1 &&
      options.actorCount <= 2,
    'actor bound requires one or two actual participants',
  );
  requireProof(
    options.text.length > 0 &&
      Number.isFinite(options.beforeFontSize) &&
      options.beforeFontSize > 0 &&
      Number.isFinite(options.afterFontSize) &&
      options.afterFontSize > 0 &&
      options.beforeFontSize !== options.afterFontSize,
    'requires one nonempty text font-size action',
  );
  requireProof(
    before.workspaceId === after.workspaceId &&
      before.generation === after.generation,
    'workspace/generation identity changed',
  );
  validHistory(before);
  validHistory(after);
  requireProof(
    isDeepStrictEqual(
      after.history.slice(0, before.history.length),
      before.history,
    ),
    'history prefix changed',
  );
  const suffix = after.history.slice(before.history.length);
  requireProof(
    suffix.length === 2 && suffix.length <= MAX_ROWS,
    'requires exactly one semantic plus one changed author geometry row',
  );
  requireProof(
    after.diagnostics && after.diagnostics.rows.length === suffix.length,
    'diagnostic rows do not exactly cover new history',
  );
  const beforeBytes = snapshot(before, 'before');
  const afterBytes = snapshot(after, 'after');
  const replay = hydrated(beforeBytes);
  let final: Y.Doc | undefined;
  const bodies: Y.Doc[] = [];
  try {
    final = hydrated(afterBytes);
    const selected = target(replay, options);
    bodies.push(selected.body.doc);
    const finalTarget = target(final, {
      ...options,
      pageId: selected.pageId,
      nodeId: selected.nodeId,
    });
    bodies.push(finalTarget.body.doc);
    const beforeXml = xmlValue(selected.fragment);
    const expectedXml = fontOnly(
      beforeXml,
      options.beforeFontSize,
      options.afterFontSize,
    );
    const baselineGeometry = geometry(selected.node);
    const finalGeometry = geometry(finalTarget.node);
    const grows = options.afterFontSize > options.beforeFontSize;
    requireProof(
      grows
        ? finalGeometry.width > baselineGeometry.width &&
            finalGeometry.height > baselineGeometry.height
        : finalGeometry.width < baselineGeometry.width &&
            finalGeometry.height < baselineGeometry.height,
      'auto-sized font geometry must change both axes in the font-size direction',
    );
    if (options.expectedGeometry)
      requireProof(
        isDeepStrictEqual(finalGeometry, options.expectedGeometry),
        'geometry endpoint disagrees with actual settled UI',
      );
    const textPath = [
      'pages',
      selected.pageId,
      'nodes',
      selected.nodeId,
      TEXT_BODY,
    ];
    const nodePath = textPath.slice(0, -1);
    const records: CanonicalFontActionEvidence['rows'][number][] = [];
    const geometryClients = new Set<number>(),
      writers = new Set<number>();
    let semanticClient: number | undefined;
    let totalBytes = 0;
    let previousStateHash = before.stateHash;
    for (const [index, row] of after.diagnostics.rows.entries()) {
      const history = suffix[index]!;
      requireProof(
        row.serverSeq === before.headSeq + index + 1 &&
          row.serverSeq === history.serverSeq,
        'diagnostic suffix is not contiguous',
      );
      requireProof(
        row.updateId !== null &&
          row.updateId === history.updateId &&
          row.updateHash === history.updateHash,
        'row history metadata mismatch',
      );
      const update = bytes(row.update, 'row');
      totalBytes += update.length;
      requireProof(totalBytes <= MAX_BYTES, 'aggregate row byte bound');
      requireProof(sha(update) === row.updateHash, 'row digest mismatch');
      const resultingStateHash = nextStateHash(
        previousStateHash,
        row.updateHash,
      );
      requireProof(
        history.stateHash === resultingStateHash,
        'suffix state hash chain mismatch',
      );
      previousStateHash = resultingStateHash;
      const decoded = Y.decodeUpdate(update);
      const clients = new Set(
        decoded.structs.map((struct) => struct.id.client),
      );
      requireProof(
        clients.size === 1,
        'each row requires exactly one added-struct writer',
      );
      const clientId = [...clients][0]!;
      writers.add(clientId);
      requireProof(
        writers.size <= options.actorCount,
        'more Yjs writers than actual participants',
      );
      // Copy every callback immediately. Yjs may emit an empty format-cleanup
      // transaction after the actual text transaction; it must not erase proof.
      const changes: {
        type: ChangedYType;
        keys: (string | null)[];
      }[] = [];
      const onTransaction = (transaction: Y.Transaction) => {
        for (const [type, keys] of transaction.changed)
          changes.push({ type, keys: [...keys] });
      };
      const prior = replay.toJSON();
      replay.on('afterTransaction', onTransaction);
      try {
        Y.applyUpdate(replay, update);
      } finally {
        replay.off('afterTransaction', onTransaction);
      }
      requireProof(
        changes.length > 0,
        'row has no integrated transaction write footprint',
      );
      const paths = publicChanges(prior, replay.toJSON());
      const bodyEntries = appendedBodyEntries(decoded);
      if (bodyEntries !== null) {
        requireProof(
          semanticClient === undefined,
          'more than one semantic font publication',
        );
        requireProof(
          changes.every(({ type }) => Object.is(type, selected.carrier)),
          'semantic writes outside target text body',
        );
        requireProof(
          paths.length === 1 && isDeepStrictEqual(paths[0], textPath),
          'semantic public changes outside target text body',
        );
        requireProof(
          bodyEntries.every((entry) => formatOnlyBodyEntry(entry, clientId)),
          'semantic body update is not format-only by the row writer',
        );
        // Follow the carrier as every peer does: integrate what was appended.
        for (const entry of bodyEntries)
          Y.applyUpdate(selected.body.doc, entry);
        requireProof(
          isDeepStrictEqual(xmlValue(selected.fragment), expectedXml),
          'semantic change is not font-only at the expected value',
        );
        semanticClient = clientId;
        records.push({
          serverSeq: row.serverSeq,
          updateId: row.updateId,
          updateHash: row.updateHash,
          clientId,
          kind: 'semantic',
          changedKeys: [TEXT_BODY],
        });
      } else {
        requireProof(
          decoded.structs.every(
            (struct) =>
              struct instanceof Y.Item &&
              struct.content instanceof Y.ContentAny,
          ),
          'semantic/geometry format contains other authored data',
        );
        requireProof(
          semanticClient !== undefined,
          'geometry precedes the semantic font action',
        );
        requireProof(
          !geometryClients.has(clientId),
          'geometry writer repeated',
        );
        requireProof(
          clientId === semanticClient,
          'geometry writer must match the semantic author',
        );
        geometryClients.add(clientId);
        requireProof(
          changes.every(
            ({ type, keys }) =>
              Object.is(type, selected.node) &&
              keys.length > 0 &&
              keys.every((key) => key !== null && GEOMETRY_KEYS.has(key)),
          ),
          'geometry transaction keys touch unrelated fields',
        );
        requireProof(
          paths.length > 0 &&
            paths.every(
              (path) =>
                path.length === nodePath.length + 1 &&
                isDeepStrictEqual(path.slice(0, -1), nodePath) &&
                SIZE_KEYS.has(path.at(-1)!),
            ),
          'geometry public changes must be width/height only',
        );
        requireProof(
          isDeepStrictEqual(geometry(selected.node), finalGeometry),
          'geometry row does not match settled endpoint',
        );
        const changedKeys = [
          ...new Set(
            changes
              .flatMap(({ keys }) => keys)
              .filter((key): key is string => key !== null),
          ),
        ].sort();
        records.push({
          serverSeq: row.serverSeq,
          updateId: row.updateId,
          updateHash: row.updateHash,
          clientId,
          kind: 'derived',
          changedKeys,
        });
      }
    }
    requireProof(
      semanticClient !== undefined && geometryClients.size === 1,
      'requires exactly one semantic font change and changed author geometry',
    );
    requireProof(
      isDeepStrictEqual(xmlValue(selected.fragment), expectedXml),
      'final semantic font-only state',
    );
    requireProof(
      isDeepStrictEqual(xmlValue(finalTarget.fragment), expectedXml),
      'verified after snapshot body is not the replayed font-only state',
    );
    requireProof(
      isDeepStrictEqual(replay.toJSON(), final.toJSON()),
      'replay public state disagrees with verified after snapshot',
    );
    requireProof(
      isDeepStrictEqual(
        Y.decodeStateVector(Y.encodeStateVector(replay)),
        Y.decodeStateVector(Y.encodeStateVector(final)),
      ),
      'replay state vector disagrees with verified after snapshot',
    );
    return {
      target: { pageId: selected.pageId, nodeId: selected.nodeId },
      beforeHead: before.headSeq,
      afterHead: after.headSeq,
      beforeSnapshotDigest: before.snapshotSha256,
      afterSnapshotDigest: after.snapshotSha256,
      semanticClientId: semanticClient,
      geometryClientIds: [...geometryClients],
      before: { fontSize: options.beforeFontSize, geometry: baselineGeometry },
      after: { fontSize: options.afterFontSize, geometry: finalGeometry },
      rows: records,
    };
  } finally {
    for (const body of bodies) body.destroy();
    replay.destroy();
    final?.destroy();
  }
}
