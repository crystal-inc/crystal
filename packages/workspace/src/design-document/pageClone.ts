/**
 * Y.Map deep-clone + page duplication. Cloning a page means walking every node
 * Y.Map and reconstructing each nested Y-type: a Y-type can't be attached to
 * two parents, so a plain re-set won't do. Node ids are regenerated and every
 * cross-node reference is remapped so the new page's hierarchy is
 * self-contained. Pure structural work over Y types: no `WorkspaceDoc` state.
 */

import * as Y from 'yjs';
import {
  COMPONENT_SET_DEFAULT_VARIANT_ID,
  INSTANCE_VARIANT_ID,
  INSTANCE_COMPONENT_SET_ID,
  NODES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_VERSION,
  readHierarchyPlacement,
  writeHierarchyPlacement,
  type RawHierarchyPlacement,
} from '@repo/engine/scene';
import {
  PAGE_CANVAS_BACKGROUND,
  PAGE_DARK_CANVAS_COLOR,
  PAGE_EMPTY_CANVAS_INTRO_PENDING,
  PAGE_ROLE,
} from './pageKeys';
import {
  parsePageCanvasBackground,
  parsePageCanvasColor,
} from './pageCanvasBackground';
import { parsePageRole } from './pageRole';
import { remapPageCopyReference } from './pageCopyReferences';

export interface ClonePageIntoParams {
  yPages: Y.Map<Y.Map<unknown>>;
  sourceId: string;
  newPageId: string;
  newName: string | undefined;
  index: string;
  groupId: string | null;
}

/**
 * Deep-clone the page `sourceId` into `yPages` under `newPageId`. No-op when
 * the source page id is unknown. Caller must run this inside a `transact(...)`
 * so the whole clone lands as one Yjs transaction.
 *
 * Node ids are regenerated via `crypto.randomUUID()` and `SYS_PARENT_ID` plus
 * any cross-node references (`componentSet.defaultVariantId`,
 * `instance.componentSetId` / `variantId`, and those inside values that
 * `remapPageCopyReference` names) are remapped through the
 * `oldId → newId` map so the new page's hierarchy is self-contained.
 */
export function clonePageInto(params: ClonePageIntoParams): void {
  beginPageClone(params)?.writeSlice(() => true);
}

/** A page clone whose nodes are written slice by slice. */
export interface PageCloneWriter {
  /**
   * Copy the next nodes, parents before children: one, then more while
   * `more()` (asked after each) answers true. Run inside a transaction.
   * Answers whether nodes remain.
   */
  writeSlice(more: () => boolean): boolean;
}

/**
 * `clonePageInto` split at its seam: writes the new page itself (run it inside
 * a `transact(...)`) and answers a writer for its nodes, so a large page can
 * be copied over several transactions of one action. Written to the end, the
 * page holds what `clonePageInto` writes. `null` when the source is unknown.
 */
export function beginPageClone(
  params: ClonePageIntoParams,
): PageCloneWriter | null {
  const { yPages, sourceId, newPageId, newName, index, groupId } = params;
  const source = yPages.get(sourceId);
  if (!source) return null;

  const sourceNodes = source.get(NODES) as Y.Map<Y.Map<unknown>> | undefined;
  const sourceName = (source.get(SYS_NAME) as string | undefined) ?? 'Untitled';

  // Pre-compute id remap so parent/ref rewrites can be done in a single pass.
  const idMap = new Map<string, string>();
  if (sourceNodes) {
    for (const oldId of sourceNodes.keys()) {
      idMap.set(oldId, crypto.randomUUID());
    }
  }

  const newYNodes = new Y.Map<Y.Map<unknown>>();
  const yPage = new Y.Map<unknown>();
  yPage.set(SYS_ID, newPageId);
  yPage.set(SYS_NAME, newName ?? `${sourceName} copy`);
  yPage.set(SYS_INDEX, index);
  yPage.set(SYS_PARENT_ID, groupId);
  yPage.set(SYS_VERSION, 1);
  yPage.set(NODES, newYNodes);
  // A copy looks like its source, background included.
  const background = parsePageCanvasBackground(
    source.get(PAGE_CANVAS_BACKGROUND),
  );
  if (background) yPage.set(PAGE_CANVAS_BACKGROUND, { ...background });
  const darkColor = parsePageCanvasColor(source.get(PAGE_DARK_CANVAS_COLOR));
  if (darkColor !== null) yPage.set(PAGE_DARK_CANVAS_COLOR, darkColor);
  const role = parsePageRole(source.get(PAGE_ROLE));
  if (role) yPage.set(PAGE_ROLE, role);
  if (idMap.size === 0) yPage.set(PAGE_EMPTY_CANVAS_INTRO_PENDING, true);
  // Attach to the doc first so subsequent nested sets have a live parent.
  yPages.set(newPageId, yPage);

  // Where each node sits now: a peer moving one between slices must not
  // change the copy, which matches a single-shot clone of this moment.
  const placements = new Map<string, RawHierarchyPlacement>();
  const order = sourceNodes ? parentsFirst(sourceNodes, placements) : [];
  const deleted = new Set<string>();
  let next = 0;
  return {
    writeSlice: (more) => {
      if (next >= order.length) return false;
      do {
        const id = order[next++]!;
        const placement = placements.get(id)!;
        // A parent deleted before it was copied: the child stands as a root,
        // as the source graph projects it.
        const kept = deleted.has(placement.parentId as string)
          ? { ...placement, parentId: null }
          : placement;
        if (!copyNode(sourceNodes!, newYNodes, idMap, id, kept))
          deleted.add(id);
      } while (more() && next < order.length);
      return next < order.length;
    },
  };
}

/**
 * The page's node ids with every parent before its children, so a page
 * copied over several transactions never shows a child without its parent.
 * Nodes no root reaches (a parent-link cycle) follow in store order.
 * Records each node's placement as read into `placements`.
 */
function parentsFirst(
  nodes: Y.Map<Y.Map<unknown>>,
  placements: Map<string, RawHierarchyPlacement>,
): string[] {
  const children = new Map<string | null, string[]>();
  nodes.forEach((yNode, id) => {
    const placement = readHierarchyPlacement(yNode);
    placements.set(id, placement);
    const parent = placement.parentId;
    const key = typeof parent === 'string' && nodes.has(parent) ? parent : null;
    let list = children.get(key);
    if (!list) children.set(key, (list = []));
    list.push(id);
  });
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (parent: string | null) => {
    for (const id of children.get(parent) ?? []) {
      if (seen.has(id)) continue;
      seen.add(id);
      order.push(id);
    }
  };
  visit(null);
  for (let at = 0; at < order.length; at += 1) visit(order[at]!);
  for (const id of nodes.keys())
    if (!seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  return order;
}

function copyNode(
  sourceNodes: Y.Map<Y.Map<unknown>>,
  newYNodes: Y.Map<Y.Map<unknown>>,
  idMap: ReadonlyMap<string, string>,
  oldId: string,
  placement: RawHierarchyPlacement,
): boolean {
  const yNode = sourceNodes.get(oldId);
  if (!yNode) return false;
  const newId = idMap.get(oldId)!;
  // Read remap-relevant fields from the SOURCE before cloning: the cloned
  // Y.Map must be attached to its parent before any reads/writes on it, so
  // we gather the remap inputs from the source first.
  const oldParent = placement.parentId as string | null | undefined;
  const oldDefaultVariant = yNode.get(COMPONENT_SET_DEFAULT_VARIANT_ID) as
    string | undefined;
  const oldMainComponent = yNode.get(INSTANCE_COMPONENT_SET_ID) as
    string | undefined;
  const oldActiveVariant = yNode.get(INSTANCE_VARIANT_ID) as string | undefined;

  const cloned = deepCloneYMap(yNode);
  // Attach before mutating to ensure Y-internal state is valid.
  newYNodes.set(newId, cloned);

  cloned.set(SYS_ID, newId);
  const newParent = oldParent ? (idMap.get(oldParent) ?? oldParent) : null;
  // The placement is one value: rewrite the composite with the legacy
  // pair, or the copied composite would keep the SOURCE page's parent id.
  if (typeof placement.index === 'string')
    writeHierarchyPlacement(cloned, newParent, placement.index);
  else cloned.set(SYS_PARENT_ID, newParent);
  if (oldDefaultVariant !== undefined) {
    cloned.set(
      COMPONENT_SET_DEFAULT_VARIANT_ID,
      idMap.get(oldDefaultVariant) ?? oldDefaultVariant,
    );
  }
  if (oldMainComponent !== undefined) {
    // Instances may point at a component in another page: only remap when
    // the target was inside the duplicated page.
    cloned.set(
      INSTANCE_COMPONENT_SET_ID,
      idMap.get(oldMainComponent) ?? oldMainComponent,
    );
  }
  if (oldActiveVariant !== undefined) {
    cloned.set(
      INSTANCE_VARIANT_ID,
      idMap.get(oldActiveVariant) ?? oldActiveVariant,
    );
  }
  // References inside stored values: prototype targets, behavior
  // `nodeRefs`, an instance's own prototype override.
  yNode.forEach((value, key) => {
    const remapped = remapPageCopyReference(key, value, (id) => idMap.get(id));
    if (remapped !== undefined) cloned.set(key, remapped);
  });
  return true;
}

/**
 * Deep-clone a Y.Map, recreating nested map, array, text and XML values.
 * Plain JSON values are copied via structured-clone (JSON round-trip is used
 * as a safe universal fallback since Y stored values are always JSON-shaped).
 *
 * A Y-type cannot be attached to two parents, so we cannot just re-set the
 * original child on a new map. We have to reconstruct each nested type.
 */
export function deepCloneYMap(src: Y.Map<unknown>): Y.Map<unknown> {
  const dst = new Y.Map<unknown>();
  src.forEach((value, key) => {
    dst.set(key, cloneYValue(value));
  });
  return dst;
}

export function cloneYValue(value: unknown): unknown {
  if (value instanceof Y.Map) {
    return deepCloneYMap(value as Y.Map<unknown>);
  }
  if (value instanceof Y.Array) {
    const out = new Y.Array<unknown>();
    const items: unknown[] = [];
    for (const item of value as Y.Array<unknown>) items.push(cloneYValue(item));
    if (items.length) out.push(items);
    return out;
  }
  if (value instanceof Y.XmlFragment || value instanceof Y.XmlText) {
    // Yjs preserves element attributes and formatted XML text in a detached
    // clone, ready to attach under the copied node. XmlText is also a Y.Text.
    return value.clone();
  }
  if (value instanceof Y.Text) {
    return new Y.Text(value.toString());
  }
  if (value === null || typeof value !== 'object') return value;
  // A text body's carrier holds the body's update log: copying the bytes
  // copies the body document item for item, so its anchors keep resolving.
  if (value instanceof Uint8Array) return value.slice();
  // Plain JSON-shaped value (array of primitives, object, etc.).
  return JSON.parse(JSON.stringify(value));
}
