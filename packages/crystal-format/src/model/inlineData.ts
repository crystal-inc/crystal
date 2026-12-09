import { sha256 } from '@repo/shared';
import type {
  CrystalAttrValue,
  CrystalAttrs,
  CrystalDocument,
  CrystalNode,
} from './types';

/**
 * Inline data — a `data:` URL stored in an attribute (an Image node's `src` after a web
 * import) — shown to a reader as a short HANDLE instead of its bytes, and resolved back.
 *
 * A data URL is the storage model and stays one: only the TEXT a reader is shown changes.
 * One imported photo is megabytes of base64 that tells a reader nothing it can use, so a
 * printed window that carried it verbatim would be sized by its images rather than by its
 * design. The handle names the same value deterministically —
 *
 *   `asset:image/png;sha256=<24 hex>;bytes=<decoded size>`
 *
 * — carrying the media type and size a reader needs to know what it is, in a spelling that is
 * not a usable URL. Text written back with a handle in it is resolved against the document the
 * handle came from (`resolveInlineData`): echoing a handle unchanged writes the original value,
 * and copying it onto another node copies the original value.
 */

/** A data URL up to this many characters is printed verbatim: a small icon costs less than its handle. */
export const MAX_VERBATIM_DATA_URL_CHARS = 256;

const HANDLE_PATTERN =
  /^asset:[a-z0-9.+-]+\/[a-z0-9.+-]+;sha256=[0-9a-f]{24};bytes=\d+$/;
const MEDIA_TYPE_PATTERN = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/;

/** Whether `value` is spelled as a handle `elideInlineData` produces. */
export function isInlineDataHandle(value: string): boolean {
  return HANDLE_PATTERN.test(value);
}

function isLongDataUrl(value: string): boolean {
  return (
    value.length > MAX_VERBATIM_DATA_URL_CHARS &&
    value.slice(0, 5).toLowerCase() === 'data:'
  );
}

/** The handle naming one data URL: its media type, payload size and a content hash. */
function handleFor(dataUrl: string): string {
  const comma = dataUrl.indexOf(',');
  const header = (
    comma < 0 ? dataUrl.slice(5) : dataUrl.slice(5, comma)
  ).toLowerCase();
  const parameters = header.split(';');
  const declared = parameters[0]!.trim();
  const mediaType =
    declared === ''
      ? 'text/plain'
      : MEDIA_TYPE_PATTERN.test(declared)
        ? declared
        : 'application/octet-stream';
  const payload = comma < 0 ? '' : dataUrl.slice(comma + 1);
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  const bytes = parameters.includes('base64')
    ? Math.max(0, Math.floor((payload.length * 3) / 4) - padding)
    : payload.length;
  return `asset:${mediaType};sha256=${sha256(dataUrl).slice(0, 24)};bytes=${bytes}`;
}

type ElidedNode = Readonly<{
  node: CrystalNode;
  /** handle → original data URL, for every value this node elided; `null` when it elided none. */
  originals: ReadonlyMap<string, string> | null;
}>;

/**
 * Owner: each source node (immutable; a changed node is a new object). Validity: the node
 * itself, so nothing invalidates it. Capacity: one entry per live node, released with it.
 */
const elided = new WeakMap<CrystalNode, ElidedNode>();

/** Replaces every long data URL among `value`'s string leaves; returns `value` itself when there was none. */
function elideValue(
  value: CrystalAttrValue,
  originals: Map<string, string>,
): CrystalAttrValue {
  if (typeof value === 'string') {
    if (!isLongDataUrl(value)) return value;
    const handle = handleFor(value);
    originals.set(handle, value);
    return handle;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map((item: CrystalAttrValue) => {
      const next = elideValue(item, originals);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? out : value;
  }
  if (value !== null && typeof value === 'object') {
    let changed = false;
    const out: Record<string, CrystalAttrValue> = {};
    for (const [key, item] of Object.entries(
      value as { readonly [key: string]: CrystalAttrValue },
    )) {
      const next = elideValue(item, originals);
      if (next !== item) changed = true;
      out[key] = next;
    }
    return changed ? out : value;
  }
  return value;
}

function elidedEntry(node: CrystalNode): ElidedNode {
  const cached = elided.get(node);
  if (cached) return cached;
  const originals = new Map<string, string>();
  const attrs = elideValue(node.attrs, originals) as CrystalAttrs;
  const entry: ElidedNode =
    attrs === node.attrs
      ? { node, originals: null }
      : { node: { ...node, attrs }, originals };
  elided.set(node, entry);
  return entry;
}

/** `node` with every long data URL in its attributes shown as a handle — the same object when it has none. */
export function elideInlineData(node: CrystalNode): CrystalNode {
  return elidedEntry(node).node;
}

/** A read-only view of a node map whose nodes are elided as they are read — no copy of the map. */
class ElidedNodeMap implements ReadonlyMap<string, CrystalNode> {
  private readonly source: ReadonlyMap<string, CrystalNode>;
  constructor(source: ReadonlyMap<string, CrystalNode>) {
    this.source = source;
  }
  get size(): number {
    return this.source.size;
  }
  get(id: string): CrystalNode | undefined {
    const node = this.source.get(id);
    return node && elideInlineData(node);
  }
  has(id: string): boolean {
    return this.source.has(id);
  }
  forEach(
    callback: (
      value: CrystalNode,
      key: string,
      map: ReadonlyMap<string, CrystalNode>,
    ) => void,
    thisArg?: unknown,
  ): void {
    for (const [id, node] of this.source)
      callback.call(thisArg, elideInlineData(node), id, this);
  }
  *entries(): MapIterator<[string, CrystalNode]> {
    for (const [id, node] of this.source) yield [id, elideInlineData(node)];
  }
  keys(): MapIterator<string> {
    return this.source.keys();
  }
  *values(): MapIterator<CrystalNode> {
    for (const node of this.source.values()) yield elideInlineData(node);
  }
  [Symbol.iterator](): MapIterator<[string, CrystalNode]> {
    return this.entries();
  }
}

/**
 * Owner: each source document (immutable). Validity: the document itself. Capacity: one view
 * per live document, released with it.
 */
const elidedDocuments = new WeakMap<CrystalDocument, CrystalDocument>();

/** `doc` as a reader is shown it: every node's long data URLs as handles. Nodes are elided lazily, as they are read. */
export function elideDocumentInlineData(doc: CrystalDocument): CrystalDocument {
  const cached = elidedDocuments.get(doc);
  if (cached) return cached;
  const view: CrystalDocument = { ...doc, nodes: new ElidedNodeMap(doc.nodes) };
  elidedDocuments.set(doc, view);
  return view;
}

/** Collects every handle among `value`'s string leaves. */
function collectHandles(value: CrystalAttrValue, into: Set<string>): void {
  if (typeof value === 'string') {
    if (isInlineDataHandle(value)) into.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectHandles(item, into);
  } else if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) collectHandles(item, into);
  }
}

function restoreValue(
  value: CrystalAttrValue,
  originals: ReadonlyMap<string, string>,
): CrystalAttrValue {
  if (typeof value === 'string') return originals.get(value) ?? value;
  if (Array.isArray(value))
    return value.map((item: CrystalAttrValue) => restoreValue(item, originals));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, CrystalAttrValue> = {};
    for (const [key, item] of Object.entries(
      value as { readonly [key: string]: CrystalAttrValue },
    ))
      out[key] = restoreValue(item, originals);
    return out;
  }
  return value;
}

export interface InlineDataResolution {
  /** `fragment` with every resolvable handle replaced by the data URL it names. */
  readonly doc: CrystalDocument;
  /** Handles that name no inline data in any source document; left as written in `doc`. */
  readonly unresolved: readonly string[];
}

/**
 * Rewrites the handles in `fragment` (text a reader wrote back, parsed) to the data URLs they
 * name in `sources` — the documents the reader was shown. The handle → data URL map is built
 * only when the fragment actually contains a handle, from the per-node elision cache.
 */
export function resolveInlineData(
  fragment: CrystalDocument,
  sources: readonly CrystalDocument[],
): InlineDataResolution {
  const handles = new Set<string>();
  for (const node of fragment.nodes.values())
    collectHandles(node.attrs, handles);
  if (handles.size === 0) return { doc: fragment, unresolved: [] };
  const originals = new Map<string, string>();
  for (const source of sources) {
    for (const node of source.nodes.values()) {
      const entry = elidedEntry(node);
      if (!entry.originals) continue;
      for (const [handle, original] of entry.originals)
        if (handles.has(handle)) originals.set(handle, original);
    }
    if (originals.size === handles.size) break;
  }
  const nodes = new Map<string, CrystalNode>();
  for (const [id, node] of fragment.nodes) {
    const found = new Set<string>();
    collectHandles(node.attrs, found);
    nodes.set(
      id,
      found.size === 0
        ? node
        : {
            ...node,
            attrs: restoreValue(node.attrs, originals) as CrystalAttrs,
          },
    );
  }
  return {
    doc: { ...fragment, nodes },
    unresolved: [...handles].filter((handle) => !originals.has(handle)),
  };
}
