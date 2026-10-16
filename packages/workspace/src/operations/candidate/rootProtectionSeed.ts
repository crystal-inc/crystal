/** Private seed for root protection, not a workspace snapshot. Unrelated values
 * can be omitted only because this inspector checks roots, not scene semantics.
 * Never install this projection in the authoritative document. */
import * as Y from 'yjs';
import {
  SERVER_WRITE_ONLY_WORKSPACE_ROOTS,
  KNOWN_ROOTS,
} from '../../doc/workspaceRoots';
const MAX_SEED_INSPECTIONS = 250_000;
class ProtectionSeedLimitError extends Error {}
export function encodeRootProtectionSeed(
  source: Y.Doc,
  decoded: ReturnType<typeof Y.decodeUpdate>,
): Uint8Array {
  // Pending activation and already-incompatible roots need the full reference representation.
  if (
    source.store.pendingStructs ||
    source.store.pendingDs ||
    [...source.share].some(
      ([name, root]) => !KNOWN_ROOTS.has(name) || root._start !== null,
    )
  )
    return Y.encodeStateAsUpdate(source);
  const pinned = new Map<number, Set<Y.Item>>();
  const queue: Y.Item[] = [];
  let visits = 0;
  const consume = () => {
    if (++visits > MAX_SEED_INSPECTIONS) throw new ProtectionSeedLimitError();
  };
  const pin = (item: Y.AbstractStruct | undefined) => {
    consume();
    if (!(item instanceof Y.Item)) return;
    let set = pinned.get(item.id.client);
    if (!set) {
      set = new Set();
      pinned.set(item.id.client, set);
    }
    if (set.has(item)) return;
    set.add(item);
    queue.push(item);
  };
  const at = (id: Y.ID | null) => {
    if (!id) return;
    consume();
    const items = source.store.clients.get(id.client);
    if (
      !items?.length ||
      id.clock < 0 ||
      id.clock >= items.at(-1)!.id.clock + items.at(-1)!.length
    )
      return;
    pin(items[Y.findIndexSS(items, id.clock)]);
  };
  const range = (client: number, clock: number, length: number) => {
    consume();
    const items = source.store.clients.get(client);
    if (
      !items?.length ||
      clock >= items.at(-1)!.id.clock + items.at(-1)!.length
    )
      return;
    for (let i = Y.findIndexSS(items, clock); i < items.length; i++) {
      const item = items[i]!;
      if (item.id.clock >= clock + length) break;
      pin(item);
    }
  };
  const references = (item: Y.Item) => {
    at(item.origin);
    at(item.rightOrigin);
    if (item.parent instanceof Y.ID) at(item.parent);
    else if (item.parent instanceof Y.AbstractType)
      pin(item.parent._item ?? undefined);
  };
  const seenTypes = new Set<Y.ContentType['type']>();
  const preserveTree = (root: Y.ContentType['type']) => {
    const remaining = [root];
    while (remaining.length) {
      const type = remaining.pop()!;
      consume();
      if (seenTypes.has(type)) continue;
      seenTypes.add(type);
      const visit = (item: Y.Item) => {
        pin(item);
        if (item.content instanceof Y.ContentType)
          remaining.push(item.content.type);
      };
      for (const item of type._map.values()) visit(item);
      for (let item = type._start; item !== null; item = item.right)
        visit(item);
    }
  };
  try {
    for (const struct of decoded.structs) {
      range(struct.id.client, struct.id.clock, struct.length);
      if (struct instanceof Y.Item) references(struct);
    }
    for (const [client, deletions] of decoded.ds.clients)
      for (const deletion of deletions)
        range(client, deletion.clock, deletion.len);
    for (const name of SERVER_WRITE_ONLY_WORKSPACE_ROOTS) {
      const root = source.share.get(name);
      if (root) preserveTree(root);
    }
    for (let index = 0; index < queue.length; index++) {
      const item = queue[index]!;
      references(item);
      pin(item.left ?? undefined);
      pin(item.right ?? undefined);
    }
  } catch (error) {
    if (!(error instanceof ProtectionSeedLimitError)) throw error;
    return Y.encodeStateAsUpdate(source);
  }
  // Structs are borrowed only for read-only encoding. No update is ever applied
  // to this view; the caller decodes these bytes into its own isolated document.
  const skeleton = new Y.Doc({ gc: false });
  try {
    for (const [client, originals] of source.store.clients) {
      const end = originals.at(-1)!.id.clock + originals.at(-1)!.length;
      const selected = [...(pinned.get(client) ?? [])].sort(
        (a, b) => a.id.clock - b.id.clock,
      );
      const structs: Array<Y.Item | Y.GC> = [];
      let cursor = 0;
      for (const item of selected) {
        if (cursor < item.id.clock)
          structs.push(
            new Y.GC(new Y.ID(client, cursor), item.id.clock - cursor),
          );
        structs.push(item);
        cursor = item.id.clock + item.length;
      }
      if (cursor < end)
        structs.push(new Y.GC(new Y.ID(client, cursor), end - cursor));
      skeleton.store.clients.set(client, structs);
    }
    return Y.encodeStateAsUpdate(skeleton);
  } finally {
    skeleton.destroy();
  }
}
