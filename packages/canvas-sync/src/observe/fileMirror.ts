/**
 * The CLIENT half of echo suppression, and the reason a page read happens once
 * per connection rather than once per change.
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
 * change we read the affected nodes' current values and compare. Within the
 * property type's tolerance it is our own echo and nothing is sent. Outside it,
 * a person did it, and it is sent.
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
 * ## Materialize once, patch from then on
 *
 * The whole FILE is read exactly once, when the connection pairs. After that a
 * change event is answered with the narrowest read that can answer it: nothing
 * at all for a property sync does not carry (the overwhelming majority), the
 * named nodes for a property it does, and the named node for a creation. A
 * deletion needs no read at all — the event IS the fact. So the file read is
 * bounded by pairing rather than by typing speed, which is the whole point.
 *
 * A PAGE change is answered by re-reading the page LIST and nothing else. A page
 * carries two facts — its name and its order — so the narrowest read that can
 * answer any question about pages is the whole list, and it is small enough that
 * narrowing it further would be arithmetic for its own sake. The echo rule is
 * unchanged: a list equal to the one the mirror holds is our own write coming
 * back, and the batch ends.
 *
 * Pure by construction: plain objects in, plain objects out. The client supplies
 * the reads because only the client can perform them.
 */

import { sameValue, SYNC_PROPERTIES, type SyncProperty, type SyncPropertyBag } from '../properties';
import type { ObservedNode, ObservedPage } from '../protocol';
import { CARRIED_PROPERTY_ALIASES, STRUCTURAL_ALIASES } from './carriedPropertyAliases';

/** The file as the client last knew it, in report order. */
export interface FileMirror {
  readonly fileKey: string;
  /** Every page, in order. The whole of what a page's state is. */
  readonly pages: readonly ObservedPage[];
  readonly nodes: readonly ObservedNode[];
  /**
   * Nodes the mirror still HOLDS but can no longer read — a gradient painted on
   * one after it was materialized, say.
   *
   * They stay in {@link nodes}, carrying the last value both sides agreed on,
   * for the same reason Crystal keeps its own unreadable nodes: a node dropped
   * from a page report is indistinguishable from a node somebody deleted, and
   * the reconciler would remove the counterpart. What this set is for is saying
   * so — a key ENTERING or LEAVING it is a change worth reporting, so the drop
   * travels once rather than never (the old behaviour) or on every keystroke.
   */
  readonly unreadable: readonly string[];
}

/**
 * What one read could describe, and what it could not.
 *
 * A key in neither list is a node that is GONE. A key in `unreadable` is a node
 * that is there and has no neutral reading right now. The two are different
 * facts and only the first is a deletion — collapsing them is how a fill nobody
 * could read turned into a node nobody could get back.
 */
export interface NodeRead {
  readonly nodes: readonly ObservedNode[];
  readonly unreadable: readonly string[];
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
  | { readonly kind: 'removed'; readonly nodeKey: string }
  /**
   * Something about the file's PAGES moved — one was made, removed, renamed or
   * reordered.
   *
   * One kind for all four, because a page has two carried facts and the answer
   * to every question about them is the same small read. Which page it was is
   * deliberately not carried: the client would have to be right about it, and
   * being wrong would mean a page change that never crossed.
   */
  | { readonly kind: 'pages' };

/**
 * What to read before deciding anything.
 *
 * `'none'` is the outcome that matters most: the overwhelming majority of change
 * events name properties sync does not carry, and answering them with no read
 * at all is what keeps a page read bounded by pairing instead of by keystrokes.
 *
 * `'page'` is the fallback of last resort — a property change on a node this
 * mirror has never heard of, which should not happen once creations are being
 * patched in, but is better answered by re-reading than by guessing.
 */
export type FileReadPlan =
  | { readonly kind: 'none'; readonly removed: readonly string[]; readonly pages: boolean }
  | {
      readonly kind: 'nodes';
      readonly nodeKeys: readonly string[];
      readonly removed: readonly string[];
      readonly pages: boolean;
    }
  | { readonly kind: 'file' };

export interface MirrorUpdate {
  readonly mirror: FileMirror;
  /** Whether a person would recognise what came back as an edit. */
  readonly changed: boolean;
}

/**
 * One change this client made to its own page on Crystal's behalf, with every
 * `ref` already resolved to the id the node actually got.
 *
 * The shape mirrors the protocol's `PageOperation` except for that resolution:
 * the protocol has to name a node that does not exist yet, and the mirror only
 * ever records nodes that do.
 */
export type AppliedOperation =
  | {
      readonly kind: 'create';
      readonly nodeKey: string;
      readonly nodeKind: string;
      readonly pageKey: string;
      readonly parentKey: string | null;
      readonly index: number;
      readonly properties: SyncPropertyBag;
      /** The component this node was made an instance OF, already resolved. */
      readonly componentKey?: string | null;
    }
  | { readonly kind: 'delete'; readonly nodeKey: string }
  | {
      readonly kind: 'place';
      readonly nodeKey: string;
      readonly pageKey: string;
      readonly parentKey: string | null;
      readonly index: number;
    }
  | { readonly kind: 'update'; readonly nodeKey: string; readonly properties: SyncPropertyBag };

/**
 * One change this client made to its file's PAGES, with every `ref` resolved.
 *
 * Recorded for exactly the reason a node write is: the host announces our own
 * page write as a change, and without the mirror already holding it the client
 * would report Crystal's page back to Crystal as news.
 */
export type AppliedPageOperation =
  | { readonly kind: 'create-page'; readonly pageKey: string; readonly name: string; readonly index: number }
  | { readonly kind: 'delete-page'; readonly pageKey: string }
  | { readonly kind: 'rename-page'; readonly pageKey: string; readonly name: string }
  | { readonly kind: 'move-page'; readonly pageKey: string; readonly index: number };

/** A mutable copy of a mirrored node, while one is being folded. */
type NodeDraft = { -readonly [K in keyof ObservedNode]: ObservedNode[K] };

/**
 * The node as it should now be recorded, and whether anything about it moved.
 *
 * A property that came back within its tolerance keeps the value already held,
 * rather than adopting the host's rounding. Adopting it would let a long series
 * of echoes ratchet a position away one hundred-thousandth at a time, and the
 * value we hold is the one both sides agreed on.
 *
 * Structure is absorbed the same way, except that there is no tolerance to
 * apply: a parent is a parent.
 */
function absorb(known: ObservedNode, read: ObservedNode): { node: ObservedNode; changed: boolean } {
  const moved = SYNC_PROPERTIES.filter(
    (property) => !sameValue(property, known.properties[property], read.properties[property]),
  );
  const replaced =
    known.parentKey !== read.parentKey ||
    known.index !== read.index ||
    known.kind !== read.kind ||
    // Moving to another PAGE is the same class of fact as moving to another
    // parent — a node that changed page and nothing else would otherwise read
    // as unchanged and never cross.
    known.pageKey !== read.pageKey ||
    // A node that became, or stopped being, an instance of something is a
    // different node — the same class of fact as its kind or its parent, and
    // never a property to be compared with a tolerance.
    (known.componentKey ?? null) !== (read.componentKey ?? null);
  if (moved.length === 0 && !replaced) return { node: known, changed: false };

  const properties: { [K in SyncProperty]?: SyncPropertyBag[K] } = { ...known.properties };
  for (const property of moved) {
    if (read.properties[property] === undefined) delete properties[property];
    else properties[property] = read.properties[property];
  }

  const draft: NodeDraft = {
    nodeKey: known.nodeKey,
    pageKey: read.pageKey,
    kind: read.kind,
    parentKey: read.parentKey,
    index: read.index,
    properties,
    ...(read.componentKey === undefined ? {} : { componentKey: read.componentKey }),
  };
  return { node: draft, changed: true };
}

/**
 * Give every parent's children a dense 0..n-1 order, preserving the order the
 * indices already imply.
 *
 * A narrow read tells us a node's CURRENT index, while its untouched siblings
 * still carry the index they had before the insert or the removal. Renormalizing
 * turns those two half-truths back into one consistent order without a second
 * read of the whole page. A freshly-read node wins a tie, because its index is
 * the one the host just stated.
 */
function renormalize(nodes: readonly ObservedNode[], fresh: ReadonlySet<string>): readonly ObservedNode[] {
  const order = new Map(nodes.map((node, position) => [node.nodeKey, position]));
  const ranked = new Map<string, number>();

  const byParent = new Map<string, ObservedNode[]>();
  for (const node of nodes) {
    // A node with no parent is a direct child of its PAGE, and a mirror now
    // spans a file: grouping every parentless node together would rank the top
    // level of every page as though it were one page's.
    const parent = node.parentKey ?? node.pageKey;
    const siblings = byParent.get(parent);
    if (siblings === undefined) byParent.set(parent, [node]);
    else siblings.push(node);
  }

  for (const siblings of byParent.values()) {
    const sorted = [...siblings].sort((left, right) => {
      if (left.index !== right.index) return left.index - right.index;
      const freshness = Number(fresh.has(right.nodeKey)) - Number(fresh.has(left.nodeKey));
      return freshness !== 0 ? freshness : (order.get(left.nodeKey) ?? 0) - (order.get(right.nodeKey) ?? 0);
    });
    sorted.forEach((node, rank) => ranked.set(node.nodeKey, rank));
  }

  return nodes.map((node) => {
    const rank = ranked.get(node.nodeKey) ?? node.index;
    return rank === node.index ? node : { ...node, index: rank };
  });
}

/** Every key in `keys`, plus everything beneath them. */
function withDescendants(nodes: readonly ObservedNode[], keys: readonly string[]): ReadonlySet<string> {
  const going = new Set(keys);
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of nodes) {
      if (node.parentKey !== null && going.has(node.parentKey) && !going.has(node.nodeKey)) {
        going.add(node.nodeKey);
        grew = true;
      }
    }
  }
  return going;
}

/**
 * The baseline read, performed once per connection.
 *
 * It takes no unreadable set, and cannot: {@link PageMirror.unreadable} names
 * nodes the mirror HOLDS and can no longer read, and a node the first read could
 * not describe was never held. The client reports those to Crystal as `dropped`
 * on the pairing frame instead, which is where a node that never crossed at all
 * belongs.
 */
export function materializeFile(
  fileKey: string,
  pages: readonly ObservedPage[],
  nodes: readonly ObservedNode[],
): FileMirror {
  return {
    fileKey,
    pages: pages.map((page) => ({ ...page })),
    nodes: nodes.map((node) => ({ ...node, properties: { ...node.properties } })),
    unreadable: [],
  };
}

/**
 * Whether a freshly-read page list says anything the mirror did not already
 * hold.
 *
 * Order matters and is compared as order, not as a set: reordering pages is a
 * change a designer made, and a comparison that ignored it would report nothing.
 */
function samePages(known: readonly ObservedPage[], read: readonly ObservedPage[]): boolean {
  if (known.length !== read.length) return false;
  return known.every((page, at) => {
    const fresh = read[at];
    return fresh !== undefined && fresh.pageKey === page.pageKey && fresh.name === page.name && fresh.index === page.index;
  });
}

/**
 * The mirror's unreadable set after one read.
 *
 * A key leaves it by coming back readable, or by the node going away. A key
 * joins it when the read named it and the mirror holds it. Whether the set moved
 * at all is the second answer, and it is the one that decides whether anything
 * is reported.
 */
function foldUnreadable(
  known: readonly string[],
  read: readonly ObservedNode[],
  unreadable: readonly string[],
  held: (nodeKey: string) => boolean,
): { readonly unreadable: readonly string[]; readonly changed: boolean } {
  const readable = new Set(read.map((node) => node.nodeKey));
  const next = new Set<string>();
  for (const key of known) {
    if (!readable.has(key) && held(key)) next.add(key);
  }
  for (const key of unreadable) {
    if (held(key)) next.add(key);
  }
  const changed = next.size !== known.length || known.some((key) => !next.has(key));
  return { unreadable: [...next], changed };
}

/**
 * Decide what to re-read from a batch of change events.
 *
 * A creation names a node to read. A removal names a node to forget, and needs
 * no read at all — nothing about a node that is gone can be read anyway. Only a
 * property change on a node the mirror has never heard of falls back to the
 * whole page, because the client cannot patch its way to a node it does not
 * hold and inventing one from a change event would be guessing.
 */
export function planFileRead(changes: readonly ObservedChange[], mirror: FileMirror): FileReadPlan {
  const known = new Set(mirror.nodes.map((node) => node.nodeKey));
  const nodeKeys: string[] = [];
  const removed: string[] = [];
  let pages = false;

  const wanted = (nodeKey: string): void => {
    if (!nodeKeys.includes(nodeKey)) nodeKeys.push(nodeKey);
  };

  for (const change of changes) {
    if (change.kind === 'pages') {
      pages = true;
      continue;
    }
    if (change.kind === 'removed') {
      known.delete(change.nodeKey);
      if (!removed.includes(change.nodeKey)) removed.push(change.nodeKey);
      continue;
    }
    if (change.kind === 'created') {
      known.add(change.nodeKey);
      wanted(change.nodeKey);
      continue;
    }
    if (!known.has(change.nodeKey)) return { kind: 'file' };
    const carries = change.properties.some(
      (property) => CARRIED_PROPERTY_ALIASES[property] !== undefined || STRUCTURAL_ALIASES.has(property),
    );
    if (carries) wanted(change.nodeKey);
  }

  const pending = nodeKeys.filter((nodeKey) => !removed.includes(nodeKey));
  return pending.length === 0
    ? { kind: 'none', removed, pages }
    : { kind: 'nodes', nodeKeys: pending, removed, pages };
}

/**
 * Fold a partial re-read, and a set of removals, into the mirror.
 *
 * A node that is gone takes its subtree with it: every host removes children
 * with their container, and leaving them behind would make the mirror describe a
 * page that does not exist.
 */
export function patchMirror(
  mirror: FileMirror,
  read: readonly ObservedNode[],
  removed: readonly string[] = [],
  unreadable: readonly string[] = [],
  pages?: readonly ObservedPage[],
): MirrorUpdate {
  // The page list, when one was read. Folded FIRST so that a batch which moved
  // only pages still reports, and one that moved neither still does not.
  const pagesMoved = pages !== undefined && !samePages(mirror.pages, pages);
  const nextPages = pages === undefined ? mirror.pages : pages.map((page) => ({ ...page }));

  // A read that came back with NOTHING used to end here, reporting no change —
  // which is exactly what a re-read refused for every node it was asked about
  // looks like. The mirror kept its old values, no frame went out, and the two
  // pages differed with nobody told. An unreadable node is now news.
  if (read.length === 0 && removed.length === 0 && unreadable.length === 0) {
    return pagesMoved
      ? { mirror: { ...mirror, pages: nextPages }, changed: true }
      : { mirror: pages === undefined ? mirror : { ...mirror, pages: nextPages }, changed: false };
  }

  const going = withDescendants(mirror.nodes, removed);
  const byKey = new Map(read.map((node) => [node.nodeKey, node]));
  let changed = false;

  const nodes: ObservedNode[] = [];
  for (const known of mirror.nodes) {
    if (going.has(known.nodeKey)) {
      changed = true;
      continue;
    }
    const reread = byKey.get(known.nodeKey);
    if (reread === undefined) {
      nodes.push(known);
      continue;
    }
    byKey.delete(known.nodeKey);
    const absorbed = absorb(known, reread);
    if (absorbed.changed) changed = true;
    nodes.push(absorbed.node);
  }

  // A read that names a node the mirror does not hold is news by definition.
  for (const arrived of byKey.values()) {
    if (going.has(arrived.nodeKey)) continue;
    nodes.push({ ...arrived, properties: { ...arrived.properties } });
    changed = true;
  }

  const fresh = new Set(read.map((node) => node.nodeKey));
  const held = new Set(nodes.map((node) => node.nodeKey));
  const folded = foldUnreadable(mirror.unreadable, read, unreadable, (key) => held.has(key));
  return {
    mirror: {
      fileKey: mirror.fileKey,
      pages: nextPages,
      nodes: renormalize(nodes, fresh),
      unreadable: folded.unreadable,
    },
    changed: changed || folded.changed || pagesMoved,
  };
}

/**
 * Fold a whole-page re-read into the mirror, node set included.
 *
 * A node the mirror holds that this read could not DESCRIBE is kept, carrying
 * the last value both sides agreed on. Dropping it would be reporting a page
 * without it, which reads as a deletion on the other side — content destroyed
 * because a fill had no neutral shape. A node that is in neither list really is
 * gone, and really does leave.
 */
export function replaceMirror(
  mirror: FileMirror,
  fileKey: string,
  pages: readonly ObservedPage[],
  read: readonly ObservedNode[],
  unreadable: readonly string[] = [],
): MirrorUpdate {
  // A different file entirely — there is no mirror of it to keep anything from,
  // so what this read refused was never held here either.
  if (fileKey !== mirror.fileKey) return { mirror: materializeFile(fileKey, pages, read), changed: true };

  const pagesMoved = !samePages(mirror.pages, pages);
  const known = new Map(mirror.nodes.map((node) => [node.nodeKey, node]));
  const refused = new Set(unreadable);
  const returned = new Set(read.map((node) => node.nodeKey));
  // Kept because they are undescribable, not because they are gone.
  const kept = new Set(
    mirror.nodes.flatMap((node) => (refused.has(node.nodeKey) && !returned.has(node.nodeKey) ? [node.nodeKey] : [])),
  );
  let changed = read.length + kept.size !== mirror.nodes.length;

  const nodes = read.map((fresh, index) => {
    const previous = known.get(fresh.nodeKey);
    if (previous === undefined) {
      changed = true;
      return { ...fresh, properties: { ...fresh.properties } };
    }
    if (mirror.nodes[index]?.nodeKey !== fresh.nodeKey) changed = true;
    const absorbed = absorb(previous, fresh);
    if (absorbed.changed) changed = true;
    return absorbed.node;
  });

  // Each kept node goes back roughly where it was, so the array still reads as
  // the page rather than as the page with a tail of leftovers. Their `index` is
  // what the reconciler orders by; this only keeps the two consistent.
  const all = [...nodes];
  mirror.nodes.forEach((node, position) => {
    if (kept.has(node.nodeKey)) all.splice(Math.min(position, all.length), 0, node);
  });

  const held = new Set(all.map((node) => node.nodeKey));
  const folded = foldUnreadable(mirror.unreadable, read, unreadable, (key) => held.has(key));
  return {
    mirror: { fileKey, pages: pages.map((page) => ({ ...page })), nodes: all, unreadable: folded.unreadable },
    changed: changed || folded.changed || pagesMoved,
  };
}

/**
 * What a client can read of its own page.
 *
 * Supplied by the client because only the client can perform a read; everything
 * decided ABOUT those reads stays here, where it is a table test.
 */
export interface FileReader {
  /** The whole file — its identity, its pages and every node. Once per connection. */
  readFile(): Promise<{ readonly fileKey: string; readonly pages: readonly ObservedPage[] } & NodeRead>;
  /**
   * Just these nodes. Order does not matter.
   *
   * A key that comes back in neither list is a node that is GONE. A key in
   * `unreadable` is a node that is still there and has no neutral reading right
   * now, which is a different fact and never a deletion.
   */
  readNodes(nodeKeys: readonly string[]): Promise<NodeRead>;
  /**
   * The file's page list, in order.
   *
   * Its own read because a page change costs nothing else: no node moved, and
   * re-reading the file to learn that one page was renamed would put a whole
   * document read behind a keystroke in a page name.
   */
  readPages(): Promise<readonly ObservedPage[]>;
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
  mirror: FileMirror,
  changes: readonly ObservedChange[],
  reader: FileReader,
): Promise<MirrorUpdate> {
  const plan = planFileRead(changes, mirror);
  if (plan.kind === 'file') {
    const file = await reader.readFile();
    return replaceMirror(mirror, file.fileKey, file.pages, file.nodes, file.unreadable);
  }
  // Read only when the batch said pages moved. A `undefined` here and an equal
  // list are different: the first leaves the mirror's pages alone, the second
  // is the echo of our own page write and reports nothing.
  const pages = plan.pages ? await reader.readPages() : undefined;
  if (plan.kind === 'none') return patchMirror(mirror, [], plan.removed, [], pages);
  const read = await reader.readNodes(plan.nodeKeys);
  return patchMirror(mirror, read.nodes, plan.removed, read.unreadable, pages);
}

/**
 * Record what Crystal just wrote into this page.
 *
 * This is the whole of the echo filter's memory. The host's announcement of the
 * write then reads back equal to the mirror and goes no further, and a genuine
 * edit made in the same moment reads back different and does.
 */
export function noteWrite(
  mirror: FileMirror,
  applied: readonly AppliedOperation[],
  appliedPages: readonly AppliedPageOperation[] = [],
): FileMirror {
  if (applied.length === 0 && appliedPages.length === 0) return mirror;

  let pages: ObservedPage[] = mirror.pages.map((page) => page);
  for (const operation of appliedPages) {
    switch (operation.kind) {
      case 'create-page':
        pages.push({ pageKey: operation.pageKey, name: operation.name, index: operation.index });
        break;
      case 'delete-page':
        pages = pages.filter((page) => page.pageKey !== operation.pageKey);
        break;
      case 'rename-page':
        pages = pages.map((page) => (page.pageKey === operation.pageKey ? { ...page, name: operation.name } : page));
        break;
      case 'move-page':
        pages = pages.map((page) => (page.pageKey === operation.pageKey ? { ...page, index: operation.index } : page));
        break;
    }
  }
  // The same renormalization a node's siblings get, for the same reason: a
  // freshly-stated index and its untouched neighbours' older ones are two half
  // truths, and the host is about to announce the write we are recording.
  pages = [...pages]
    .sort((left, right) => left.index - right.index)
    .map((page, index) => (page.index === index ? page : { ...page, index }));

  let nodes: ObservedNode[] = mirror.nodes.map((node) => node);
  const fresh = new Set<string>();
  const goingPages = new Set(
    appliedPages.flatMap((operation) => (operation.kind === 'delete-page' ? [operation.pageKey] : [])),
  );
  // A page taken away takes its content, exactly as the far side's host does.
  if (goingPages.size > 0) nodes = nodes.filter((node) => !goingPages.has(node.pageKey));

  for (const operation of applied) {
    switch (operation.kind) {
      case 'create': {
        nodes.push({
          nodeKey: operation.nodeKey,
          pageKey: operation.pageKey,
          kind: operation.nodeKind,
          parentKey: operation.parentKey,
          index: operation.index,
          properties: { ...operation.properties },
          ...(operation.componentKey === undefined ? {} : { componentKey: operation.componentKey }),
        });
        fresh.add(operation.nodeKey);
        break;
      }
      case 'delete': {
        const going = withDescendants(nodes, [operation.nodeKey]);
        nodes = nodes.filter((node) => !going.has(node.nodeKey));
        break;
      }
      case 'place': {
        // A move can change the PAGE, and the subtree goes with it — every host
        // moves a container's children with the container, and a mirror that
        // left them on the old page would describe a file that does not exist.
        const moving = withDescendants(nodes, [operation.nodeKey]);
        nodes = nodes.map((node) => {
          if (node.nodeKey === operation.nodeKey) {
            return { ...node, pageKey: operation.pageKey, parentKey: operation.parentKey, index: operation.index };
          }
          return moving.has(node.nodeKey) ? { ...node, pageKey: operation.pageKey } : node;
        });
        fresh.add(operation.nodeKey);
        break;
      }
      case 'update': {
        nodes = nodes.map((node) =>
          node.nodeKey === operation.nodeKey
            ? { ...node, properties: { ...node.properties, ...operation.properties } }
            : node,
        );
        break;
      }
    }
  }

  // Writing to a node does NOT make it readable again — setting `x` on a node
  // whose fill is an angular gradient leaves the gradient exactly where it was.
  // Only a read can answer that, and the host announces our write, so a read is
  // coming. Clearing the flag here would report the same cut twice, as it
  // churned readable and back. All that is dropped is what this write deleted.
  const held = new Set(nodes.map((node) => node.nodeKey));
  return {
    fileKey: mirror.fileKey,
    pages,
    nodes: renormalize(nodes, fresh),
    unreadable: mirror.unreadable.filter((key) => held.has(key)),
  };
}
