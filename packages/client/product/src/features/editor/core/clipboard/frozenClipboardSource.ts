import { generateId } from '@repo/shared';
import {
  createNode,
  createStandaloneTextFragment,
  textFragmentToPmJson,
  type BaseNode,
} from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  applyPreparedTokenStoreImport,
  prepareTokenStoreImport,
  serializeTokenStore,
  type SerializedTokenStoreV1,
} from '@repo/engine/tokens';
import { WorkspaceDoc } from '@repo/workspace';
import type { ClipboardHandler } from '@repo/renderer';

type ClipboardItems = Parameters<
  NonNullable<
    NonNullable<
      ConstructorParameters<typeof ClipboardHandler>[0]
    >['clipboardTransfer']
  >['capture']
>[1];

/** A node as it stood at copy time; a text body is kept as its content. */
interface FrozenNode {
  readonly pageId: string;
  readonly node: BaseNode;
  readonly textJson?: ReturnType<typeof textFragmentToPmJson>;
}

/**
 * What the form another file receives is derived from, frozen when the copy
 * was made: the component sets the copy's instances render (transitively,
 * wherever they live, on the page they live on), the Theme overrides each
 * copied root inherited from its ancestors, and the Token store. Its size
 * follows the components and Tokens a copy USES, not how many elements it
 * holds — the copied elements themselves are already independent clones in
 * the clipboard items.
 */
export interface FrozenClipboardSource {
  /** The copy's page, then every page a frozen set lives on, in source order. */
  readonly pageIds: readonly string[];
  readonly copyPageId: string;
  readonly componentNodes: readonly FrozenNode[];
  readonly inheritedThemes: ReadonlyMap<string, Readonly<Record<string, string>>>;
  readonly tokens: SerializedTokenStoreV1;
}

/** Every node of the frozen component sets, for resource and program capture. */
export function frozenComponentNodes(
  frozen: FrozenClipboardSource,
): readonly BaseNode[] {
  return frozen.componentNodes.map(({ node }) => node);
}

/**
 * Freeze, from `doc` as it is now, what the foreign form of `items` needs.
 * `sourceNodeIds` maps each copied clone to the node it was copied from.
 */
export function freezeClipboardSource(
  doc: WorkspaceDoc,
  pageId: string,
  graph: SceneGraphLike,
  items: ClipboardItems,
  sourceNodeIds: ReadonlyMap<string, string>,
): FrozenClipboardSource {
  const componentNodes: FrozenNode[] = [];
  const pages = doc.getPages().map((page) => page.id);
  const pageHolds = (page: string, id: string): boolean =>
    doc.getPage(page)?.sceneGraph.getNode(id) !== undefined;
  // A node id is unique within its page only.
  const frozenSets = new Set<string>();
  const pending: { node: BaseNode; pageId: string }[] = [];
  const freezeSet = (reference: { pageId: string; nodeId: string }): void => {
    const set = doc.componentIndex.resolveComponentSet(reference);
    if (!set) return;
    const key = `${set.address.pageId}\u0000${set.node.id}`;
    if (frozenSets.has(key)) return;
    frozenSets.add(key);
    for (const member of [set.node, ...set.scene.getDescendants(set.node.id)]) {
      pending.push({ node: member, pageId: set.address.pageId });
      componentNodes.push(freezeNode(set.address.pageId, member));
    }
  };
  for (const item of items) {
    if (item.kind === 'variant')
      freezeSet({ pageId, nodeId: item.componentSetId });
    else for (const node of item.nodes) pending.push({ node, pageId });
  }
  // Every id an instance names — its set, and any id in its overrides or
  // properties (a swap) — that resolves to a component set is frozen whole.
  for (let index = 0; index < pending.length; index += 1) {
    const { node, pageId: contextPageId } = pending[index]!;
    const { instance, instanceOverrides, componentProperties } =
      node.components;
    const defs = node.components.componentPropertyDefs;
    if (!instance && !instanceOverrides && !componentProperties && !defs)
      continue;
    const ids = new Set<string>();
    if (instance) ids.add(instance.componentSetId);
    collectStrings(instanceOverrides, ids);
    collectStrings(componentProperties, ids);
    collectStrings(defs, ids);
    // Resolution depends on the page a reference is read from, and a nested
    // layer reads it from its own page: freeze every page's match, so the
    // detached copy resolves it as the source did, whichever page asks.
    for (const id of ids) {
      freezeSet({ pageId: contextPageId, nodeId: id });
      for (const page of pages)
        if (page !== contextPageId && pageHolds(page, id))
          freezeSet({ pageId: page, nodeId: id });
    }
  }

  const inheritedThemes = new Map<string, Record<string, string>>();
  for (const item of items) {
    if (item.kind !== 'subtree') continue;
    const sourceId = sourceNodeIds.get(item.rootId);
    if (!sourceId) continue;
    let merged: Record<string, string> | null = null;
    for (const ancestor of graph.getAncestors(sourceId)) {
      const overrides = ancestor.components.themeOverrides?.overrides;
      if (!overrides) continue;
      merged ??= {};
      for (const [groupId, themeId] of Object.entries(overrides))
        if (!(groupId in merged)) merged[groupId] = themeId;
    }
    if (merged) inheritedThemes.set(item.rootId, merged);
  }

  const used = new Set([pageId, ...componentNodes.map((node) => node.pageId)]);
  return {
    pageIds: doc
      .getPages()
      .map((page) => page.id)
      .filter((id) => used.has(id)),
    copyPageId: pageId,
    componentNodes,
    inheritedThemes,
    tokens: serializeTokenStore(doc.tokenStore),
  };
}

/**
 * A detached document holding the frozen source and the copied clones, on
 * pages with the source's ids and order, where the foreign form is derived as
 * it would have been from the source at copy time. The caller destroys it.
 */
export async function frozenClipboardWorkspace(
  frozen: FrozenClipboardSource,
  items: ClipboardItems,
): Promise<{ doc: WorkspaceDoc; pageId: string; graph: SceneGraphLike }> {
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: `clipboard-source-${generateId()}`,
    workspaceName: 'Clipboard source',
  });
  try {
    const prepared = prepareTokenStoreImport(
      doc.tokenStore,
      frozen.tokens,
      'replace',
    );
    if (!prepared.ok)
      throw new Error('The copied Tokens could not be restored');
    const applied = applyPreparedTokenStoreImport(
      doc.tokenStore,
      prepared.value,
    );
    if (!applied.ok) throw new Error('The copied Tokens could not be restored');
    const seeded = doc.getPages().map((page) => page.id);
    for (const id of frozen.pageIds) doc.addPage(id, { id });
    for (const id of seeded) doc.removePage(id);
    const graphOf = (id: string) => doc.getPage(id)!.sceneGraph;
    await doc.atomic('Clipboard source', () => {
      for (const { pageId, node, textJson } of frozen.componentNodes) {
        const graph = graphOf(pageId);
        graph.addNode(
          withText(node, textJson),
          node.parentId && graph.getNode(node.parentId)
            ? node.parentId
            : undefined,
        );
      }
      const graph = graphOf(frozen.copyPageId);
      for (const item of items) {
        if (item.kind !== 'subtree') continue;
        const themes = frozen.inheritedThemes.get(item.rootId);
        let parentId: string | undefined;
        if (themes) {
          // The ancestors' Theme overrides, carried by a plain wrapper: the
          // copy resolves its Tokens as it did under its original parents.
          const wrapper = createNode('frame', {
            children: { clipContent: false },
            themeOverrides: { overrides: { ...themes } },
          });
          graph.addNode(wrapper);
          parentId = wrapper.id;
        }
        item.nodes.forEach((node, index) =>
          graph.addNode(
            { ...node, parentId: index === 0 ? (parentId ?? null) : node.parentId },
            index === 0 ? parentId : (node.parentId ?? undefined),
          ),
        );
      }
    });
    return {
      doc,
      pageId: frozen.copyPageId,
      graph: graphOf(frozen.copyPageId),
    };
  } catch (error) {
    await doc.destroy();
    throw error;
  }
}

function freezeNode(pageId: string, node: BaseNode): FrozenNode {
  const text = node.components.text;
  return text
    ? { pageId, node, textJson: textFragmentToPmJson(text.doc) }
    : { pageId, node };
}

function withText(
  node: BaseNode,
  textJson: FrozenNode['textJson'],
): BaseNode {
  if (!textJson || !node.components.text) return { ...node };
  return {
    ...node,
    components: {
      ...node.components,
      text: {
        ...node.components.text,
        doc: createStandaloneTextFragment(textJson),
      },
    },
  };
}

/** Every string inside plain data, skipping anything that is not plain. */
function collectStrings(value: unknown, into: Set<string>, depth = 0): void {
  if (typeof value === 'string') {
    into.add(value);
    return;
  }
  if (value === null || typeof value !== 'object' || depth > 8) return;
  if (Array.isArray(value)) {
    for (const entry of value) collectStrings(entry, into, depth + 1);
    return;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return;
  for (const entry of Object.values(value))
    collectStrings(entry, into, depth + 1);
}
