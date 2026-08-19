/**
 * The CLIENT half of echo suppression, and the reason a page read is bounded by
 * pairing rather than by editing speed.
 *
 * A client of Crystal's local document API is told about changes to its own
 * document, and it is told about ALL of them — including the ones Crystal just
 * made through the very connection it is reporting on. The host cannot help
 * here: its change event says whether the author was this user or another user
 * in the file, and a plugin acting on this user's behalf is indistinguishable
 * from the user's own hand. Left alone the two applications feed each other:
 * Crystal writes, the host announces, the client reports the announcement as
 * news, Crystal writes again.
 *
 * The filter is therefore ours, and it is built out of one fact: the change
 * event names the node and the properties that moved, but never the value they
 * moved FROM. That is enough. We keep a MIRROR of the page as we last knew it —
 * updated both when we report a value and when we write one — and on every
 * change we read the node's current value and compare. Within the property
 * type's tolerance it is our own echo and nothing is sent. Outside it, a person
 * did it, and it is sent.
 *
 * Two things this deliberately is NOT:
 *
 * - It is not a mute window. A window wide enough to cover a write is wide
 *   enough to swallow a genuine edit made during one, and there is no width
 *   that is not one of the two. Comparing values has no width.
 * - It is not a marker written onto the node. Writing plugin data raises a
 *   change event of its own, so the guard would feed the loop it exists to
 *   stop — and it would mean touching the user's file to support our own
 *   bookkeeping.
 *
 * Pure by construction: plain objects in, plain objects out. The client supplies
 * the reads because only the client can perform them.
 */

import { sameValue, type SyncProperty, type SyncPropertyValue } from '../properties';
import type { ObservedNode, PageOperation } from '../protocol';

/** The page as the client last knew it, in report order. */
export interface PageMirror {
  readonly pageKey: string;
  readonly nodes: readonly ObservedNode[];
}

/** One thing the host said happened. */
export type ObservedChange =
  | {
      readonly kind: 'properties';
      readonly nodeKey: string;
      /** The host's own property words, verbatim — see {@link CARRIED_PROPERTY_ALIASES}. */
      readonly properties: readonly string[];
    }
  | { readonly kind: 'created'; readonly nodeKey: string }
  | { readonly kind: 'removed'; readonly nodeKey: string };

/**
 * What to read before deciding anything.
 *
 * `'none'` is the outcome that matters most: the overwhelming majority of change
 * events name properties sync does not carry, and answering them with no read
 * at all is what keeps a page read bounded by pairing instead of by keystrokes.
 */
export type PageReadPlan =
  | { readonly kind: 'none' }
  | { readonly kind: 'nodes'; readonly nodeKeys: readonly string[] }
  | { readonly kind: 'page' };

export interface MirrorUpdate {
  readonly mirror: PageMirror;
  /** Whether a person would recognise what came back as an edit. */
  readonly changed: boolean;
}

/**
 * Host words that mean a property sync carries.
 *
 * Mostly the property's own name, because both hosts the SDK targets call it
 * that. The exception is worth stating: Figma reports a placement change on the
 * node's `relativeTransform`, so a client that only knew `'x'` would read
 * nothing and go silent on exactly the edit this feature exists to carry.
 */
export const CARRIED_PROPERTY_ALIASES: Readonly<Record<string, SyncProperty>> = {
  x: 'x',
  y: 'y',
  relativeTransform: 'x',
  name: 'name',
};

/** A mutable copy of a mirrored node, while one is being folded. */
type NodeDraft = { -readonly [K in keyof ObservedNode]: ObservedNode[K] };

/**
 * How to get one carried property off a node, and how to put it back.
 *
 * ONE record rather than a list beside a pair of switches: the `satisfies`
 * makes it exhaustive over {@link SyncProperty}, so adding a property to that
 * union is a compile error here until it says how it is read and written.
 * A hand-kept list would let a new property silently stop being compared, which
 * is precisely the drift the property table exists to prevent.
 */
const CARRIED = {
  x: { get: (node) => node.x, copy: (into, from) => { into.x = from.x; } },
  y: { get: (node) => node.y, copy: (into, from) => { into.y = from.y; } },
  name: { get: (node) => node.name, copy: (into, from) => { into.name = from.name; } },
  kind: { get: (node) => node.kind, copy: (into, from) => { into.kind = from.kind; } },
} as const satisfies Record<
  SyncProperty,
  { get: (node: ObservedNode) => SyncPropertyValue; copy: (into: NodeDraft, from: ObservedNode) => void }
>;

const CARRIED_PROPERTIES = Object.keys(CARRIED) as readonly SyncProperty[];

/**
 * The node as it should now be recorded, and whether anything about it moved.
 *
 * A property that came back within its tolerance keeps the value already held,
 * rather than adopting the host's rounding. Adopting it would let a long series
 * of echoes ratchet a position away one hundred-thousandth at a time, and the
 * value we hold is the one both sides agreed on.
 */
function absorb(known: ObservedNode, read: ObservedNode): { node: ObservedNode; changed: boolean } {
  const moved = CARRIED_PROPERTIES.filter(
    (property) => !sameValue(property, CARRIED[property].get(known), CARRIED[property].get(read)),
  );
  if (moved.length === 0) return { node: known, changed: false };

  const draft: NodeDraft = { ...known };
  for (const property of moved) CARRIED[property].copy(draft, read);
  return { node: draft, changed: true };
}

/** The baseline read, performed once per connection. */
export function materializePage(pageKey: string, nodes: readonly ObservedNode[]): PageMirror {
  return { pageKey, nodes: nodes.map((node) => ({ ...node })) };
}

/**
 * Decide what to re-read from a batch of change events.
 *
 * Anything that moves the node SET — a creation, a removal, or a property change
 * on a node this mirror has never heard of — falls back to the whole page. The
 * client cannot patch its way to a node it does not hold, and inventing one from
 * a change event would be guessing.
 */
export function planPageRead(changes: readonly ObservedChange[], mirror: PageMirror): PageReadPlan {
  const known = new Set(mirror.nodes.map((node) => node.nodeKey));
  const nodeKeys: string[] = [];

  for (const change of changes) {
    if (change.kind !== 'properties') return { kind: 'page' };
    if (!known.has(change.nodeKey)) return { kind: 'page' };
    const carries = change.properties.some((property) => CARRIED_PROPERTY_ALIASES[property] !== undefined);
    if (!carries) continue;
    if (!nodeKeys.includes(change.nodeKey)) nodeKeys.push(change.nodeKey);
  }

  return nodeKeys.length === 0 ? { kind: 'none' } : { kind: 'nodes', nodeKeys };
}

/** Fold a partial re-read into the mirror. */
export function patchMirror(mirror: PageMirror, read: readonly ObservedNode[]): MirrorUpdate {
  if (read.length === 0) return { mirror, changed: false };

  const byKey = new Map(read.map((node) => [node.nodeKey, node]));
  let changed = false;

  const nodes = mirror.nodes.map((known) => {
    const fresh = byKey.get(known.nodeKey);
    if (fresh === undefined) return known;
    byKey.delete(known.nodeKey);
    const absorbed = absorb(known, fresh);
    if (absorbed.changed) changed = true;
    return absorbed.node;
  });

  // A read that names a node the mirror does not hold is news by definition.
  for (const arrived of byKey.values()) {
    nodes.push({ ...arrived });
    changed = true;
  }

  return { mirror: { pageKey: mirror.pageKey, nodes }, changed };
}

/** Fold a whole-page re-read into the mirror, node set included. */
export function replaceMirror(
  mirror: PageMirror,
  pageKey: string,
  read: readonly ObservedNode[],
): MirrorUpdate {
  if (pageKey !== mirror.pageKey) return { mirror: materializePage(pageKey, read), changed: true };

  const known = new Map(mirror.nodes.map((node) => [node.nodeKey, node]));
  let changed = read.length !== mirror.nodes.length;

  const nodes = read.map((fresh, index) => {
    const previous = known.get(fresh.nodeKey);
    if (previous === undefined) {
      changed = true;
      return { ...fresh };
    }
    if (mirror.nodes[index]?.nodeKey !== fresh.nodeKey) changed = true;
    const absorbed = absorb(previous, fresh);
    if (absorbed.changed) changed = true;
    return absorbed.node;
  });

  return { mirror: { pageKey, nodes }, changed };
}

/**
 * What a client can read of its own page.
 *
 * Supplied by the client because only the client can perform a read; everything
 * decided ABOUT those reads stays here, where it is a table test.
 */
export interface PageReader {
  /** The whole page, with its identity. Used when the node set has moved. */
  readPage(): Promise<{ readonly pageKey: string; readonly nodes: readonly ObservedNode[] }>;
  /** Just these nodes. Order does not matter; a node that is gone may be absent. */
  readNodes(nodeKeys: readonly string[]): Promise<readonly ObservedNode[]>;
}

/**
 * The whole decision a client makes when its host announces changes: what to
 * read, and whether what came back is worth telling Crystal about.
 *
 * One function so that a client is a pair of reads and a socket, with no
 * judgement of its own. A second implementation of this walk would be a second
 * answer to "is this our own echo", and the two would drift.
 */
export async function absorbChanges(
  mirror: PageMirror,
  changes: readonly ObservedChange[],
  reader: PageReader,
): Promise<MirrorUpdate> {
  const plan = planPageRead(changes, mirror);
  if (plan.kind === 'none') return { mirror, changed: false };
  if (plan.kind === 'page') {
    const page = await reader.readPage();
    return replaceMirror(mirror, page.pageKey, page.nodes);
  }
  return patchMirror(mirror, await reader.readNodes(plan.nodeKeys));
}

/**
 * Record what Crystal just wrote into this page.
 *
 * This is the whole of the echo filter's memory. The host's announcement of the
 * write then reads back equal to the mirror and goes no further, and a genuine
 * edit made in the same moment reads back different and does.
 */
export function noteWrite(mirror: PageMirror, operations: readonly PageOperation[]): PageMirror {
  if (operations.length === 0) return mirror;

  const written = new Map(operations.map((operation) => [operation.nodeKey, operation]));
  return {
    pageKey: mirror.pageKey,
    nodes: mirror.nodes.map((node) => {
      const operation = written.get(node.nodeKey);
      return operation === undefined ? node : { ...node, x: operation.x, y: operation.y };
    }),
  };
}
