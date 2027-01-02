import { generateId } from '@repo/shared';
import type { FlexLayout } from '@repo/engine/layout';
import {
  createNode,
  createStandaloneTextFragment,
  type BaseNode,
  type TextComponent,
  type TextDocJson,
} from '@repo/engine/nodes';
import {
  mapInstanceTextRange,
  portableTextFillSources,
  type SceneGraphLike,
  type ResolveSceneTargetInput,
} from '@repo/engine/scene';
import {
  applyPreparedTokenStoreImport,
  prepareTokenStoreImport,
  captureTokenStoreForSerialization,
  serializeCapturedTokenStore,
  type MaterializedToken,
} from '@repo/engine/tokens';
import {
  collectNearestTokenThemeOverrides,
  WorkspaceActionRunner,
  WorkspaceDoc,
  type RemovedComponentSource,
  type WorkspaceBackend,
} from '@repo/workspace';
import type { InternalClipboardItem } from '@repo/renderer';
import { collectClipboardDefinitions } from './collectClipboardDefinitions';
import { hasClipboardTextToken } from './materializeClipboardTokens';
import {
  createClipboardTextReader,
  type ClipboardTextReader,
} from './clipboardTextReader';

/** A node as it stood at copy time; a text body is kept as its content. */
interface FrozenNode {
  readonly pageId: string;
  readonly node: BaseNode;
  readonly text?: Omit<TextComponent, 'doc'> & { readonly doc: TextDocJson };
}

/** Inputs inherited across the edge where a copied subtree was detached. */
interface FrozenClipboardParent {
  readonly rootIds: Set<string>;
  readonly themes: Readonly<Record<string, string>> | null;
  readonly flexLayout: FlexLayout | null | undefined;
}

/**
 * What the form another file receives is derived from, frozen when the copy
 * was made: the component sets the copy's instances render (transitively,
 * wherever they live, on the page they live on), the Theme and Flex context
 * of each detached root, and the copy-time Token inputs when a binding needs
 * them. Token bodies are shared immutable snapshots.
 */
export interface FrozenClipboardSource {
  readonly backend: WorkspaceBackend;
  readonly removedSources: readonly RemovedComponentSource[];
  /** The copy's page, then every page a frozen set lives on, in source order. */
  readonly pageIds: readonly string[];
  readonly copyPageId: string;
  readonly componentNodes: readonly FrozenNode[];
  /** Source-resolved range positions on the clone identities used for a foreign paste. */
  readonly items: readonly InternalClipboardItem[];
  readonly parents: readonly FrozenClipboardParent[];
  readonly tokens?: {
    readonly store: ReturnType<typeof captureTokenStoreForSerialization>;
    readonly previews: readonly MaterializedToken[];
  };
}

/**
 * Freeze, from `doc` as it is now, what the foreign form of `items` needs.
 * `sourceNodeIds` maps each copied clone to the node it was copied from.
 */
export function freezeClipboardSource(
  doc: WorkspaceDoc,
  pageId: string,
  graph: SceneGraphLike,
  items: readonly InternalClipboardItem[],
  sourceNodeIds: ReadonlyMap<string, string>,
  text: ClipboardTextReader = createClipboardTextReader(),
): FrozenClipboardSource {
  const { members, visitedIds } = collectClipboardDefinitions(
    doc,
    pageId,
    items,
    sourceNodeIds,
  );
  // Resolve ranges after every referenced page has joined the component
  // index, and before the text is detached from its source CRDT identity.
  const componentNodes = members.map(({ pageId, node }) =>
    freezeNode(
      text,
      pageId,
      portableClipboardNode(
        {
          pageId,
          graph: doc.getPage(pageId)!.sceneGraph,
          components: doc.componentIndex,
        },
        node,
        node.id,
      ),
    ),
  );
  const context = { pageId, graph, components: doc.componentIndex };
  const portableItems = items.map((item) => {
    if (item.kind === 'variant') return item;
    let nodes: BaseNode[] | undefined;
    item.nodes.forEach((node, index) => {
      const portable = portableClipboardNode(
        context,
        node,
        sourceNodeIds.get(node.id),
      );
      if (portable !== node) {
        nodes ??= [...item.nodes];
        nodes[index] = portable;
      }
    });
    return nodes ? { ...item, nodes } : item;
  });

  // Both kinds of clipboard root come from the copy page. A variant keeps
  // its own set in the detached graph, so only ancestors ABOVE that set are
  // missing. A subtree clone takes the place of its source root.
  const parents = new Map<string, FrozenClipboardParent>();
  for (const item of items) {
    const rootId = item.kind === 'variant' ? item.componentSetId : item.rootId;
    const sourceId =
      item.kind === 'variant' ? rootId : sourceNodeIds.get(rootId);
    const source = sourceId ? graph.getNode(sourceId) : undefined;
    if (!source?.parentId) continue;
    let parent = parents.get(source.parentId);
    if (!parent) {
      const themes = collectNearestTokenThemeOverrides(graph, source.parentId);
      // The occurrence resolver asks the direct Flex parent which axes it
      // allocated. The detached instance keeps those concrete box dimensions.
      const flexLayout = graph.getNode(source.parentId)?.components.children
        ?.flexLayout;
      if (!themes && !(source.components.instance && flexLayout !== undefined))
        continue;
      parent = {
        rootIds: new Set(),
        themes,
        flexLayout: structuredClone(flexLayout),
      };
      parents.set(source.parentId, parent);
    }
    if (parent.themes || source.components.instance) parent.rootIds.add(rootId);
  }

  const used = new Set([pageId, ...componentNodes.map((node) => node.pageId)]);
  const needsTokens =
    portableItems.some(
      (item) =>
        item.kind === 'subtree' &&
        item.nodes.some((node) => usesClipboardTokens(node, text)),
    ) ||
    componentNodes.some(
      ({ node, text: frozen }) =>
        usesClipboardTokens(node, text) ||
        (!!frozen && hasClipboardTextToken(frozen.doc)),
    );
  const removedSources = captureRemovedSources(
    doc,
    used,
    visitedIds,
    sourceNodeIds,
  );
  return {
    backend: doc.backend,
    removedSources,
    pageIds: doc
      .getPages()
      .map((page) => page.id)
      .filter((id) => used.has(id)),
    copyPageId: pageId,
    componentNodes,
    items: portableItems,
    parents: [...parents.values()],
    ...(needsTokens && {
      tokens: {
        store: captureTokenStoreForSerialization(doc.tokenStore),
        previews: doc.tokenStore.getPreviewStore().captureEffectiveTokens(),
      },
    }),
  };
}

/** A co-selected set gets a new ID in the clone. Keep a missing source qualified
 * at either identity wherever the copied forest can reference it. */
function captureRemovedSources(
  doc: WorkspaceDoc,
  pageIds: ReadonlySet<string>,
  references: ReadonlySet<string>,
  sourceNodeIds: ReadonlyMap<string, string>,
): RemovedComponentSource[] {
  const result: RemovedComponentSource[] = [];
  if (references.size === 0) return result;
  let clonedReferences: Map<string, string> | undefined;
  for (const removed of doc.componentRegistry.removedSourcesOnPages(pageIds)) {
    const { pageId, nodeId } = removed.reference;
    if (references.has(nodeId)) result.push(removed);
    if (!clonedReferences) {
      clonedReferences = new Map();
      for (const id of references) {
        const sourceId = sourceNodeIds.get(id);
        if (sourceId !== undefined && sourceId !== id)
          clonedReferences.set(sourceId, id);
      }
    }
    const cloneId = clonedReferences.get(nodeId);
    if (cloneId !== undefined)
      result.push({
        reference: { pageId, nodeId: cloneId },
        sourcePageId: removed.sourcePageId,
      });
  }
  return result;
}

function usesClipboardTokens(
  { components }: BaseNode,
  text: ClipboardTextReader,
): boolean {
  if (components.valueSources) return true;
  if (
    components.instanceOverrides?.properties.some(
      ({ value }) => value.kind === 'value' && value.valueSource !== undefined,
    )
  )
    return true;
  return !!components.text && hasClipboardTextToken(text.json(components.text));
}

/** Restore passes: each drops everything the previous one could not read. */
const MAX_TOKEN_RESTORE_PASSES = 4;

/**
 * Rebuild the source's Tokens in `doc`. The source may hold state the engine
 * tolerates but an import refuses (two peers naming one path at once, a Token
 * Theme naming a Set a peer removed): each refused Token, or the refused entry
 * itself, is left out, as it could not resolve at copy time either, so damage
 * elsewhere in the file never blocks the paste.
 */
function restoreFrozenTokens(
  doc: WorkspaceDoc,
  input: ReturnType<typeof serializeCapturedTokenStore>,
): void {
  const store = structuredClone(input);
  for (let pass = 1; ; pass++) {
    const prepared = prepareTokenStoreImport(doc.tokenStore, store, 'replace');
    if (prepared.ok) {
      if (applyPreparedTokenStoreImport(doc.tokenStore, prepared.value).ok)
        return;
      break;
    }
    let dropped = false;
    for (const { path } of prepared.diagnostics)
      dropped =
        dropRefused(store, path[0] === 'tokens' ? path.slice(0, 2) : path) ||
        dropped;
    if (!dropped || pass === MAX_TOKEN_RESTORE_PASSES) break;
  }
  throw new Error('The copied Tokens could not be restored');
}

/** Remove the entry `path` names; whether anything was removed. */
function dropRefused(
  root: unknown,
  path: readonly (string | number)[],
): boolean {
  if (path.length < 2) return false;
  let parent: unknown = root;
  for (const key of path.slice(0, -1)) {
    if (parent === null || typeof parent !== 'object') return false;
    parent = (parent as Record<string | number, unknown>)[key];
  }
  const last = path[path.length - 1]!;
  if (Array.isArray(parent)) {
    if (typeof last !== 'number' || last >= parent.length) return false;
    parent.splice(last, 1);
    return true;
  }
  if (parent === null || typeof parent !== 'object' || !(last in parent))
    return false;
  delete (parent as Record<string | number, unknown>)[last];
  return true;
}

/**
 * A detached document holding the frozen source and the copied clones, on
 * pages with the source's ids and order, where the foreign form is derived as
 * it would have been from the source at copy time. The caller destroys it.
 */
export async function frozenClipboardWorkspace(
  frozen: FrozenClipboardSource,
): Promise<{ doc: WorkspaceDoc; pageId: string; graph: SceneGraphLike }> {
  const doc = await WorkspaceDoc.createEphemeral({
    backend: frozen.backend,
    workspaceId: `clipboard-source-${generateId()}`,
    workspaceName: 'Clipboard source',
  });
  try {
    if (frozen.tokens) {
      restoreFrozenTokens(
        doc,
        serializeCapturedTokenStore(frozen.tokens.store),
      );
      const { previews } = frozen.tokens;
      if (previews.length) {
        const layer = doc.tokenStore
          .getPreviewStore()
          .forOwner(Symbol('clipboard'));
        layer.batch(() => {
          // A preview of a Token the restore left out has nothing to override.
          for (const token of previews)
            if (doc.tokenStore.getToken(token.id)) layer.set(token);
        });
      }
    }
    const seeded = doc.getPages().map((page) => page.id);
    for (const id of frozen.pageIds) doc.addPage(id, { id });
    for (const id of seeded) doc.removePage(id);
    const graphOf = (id: string) => doc.getPage(id)!.sceneGraph;
    const built = await new WorkspaceActionRunner(doc).run(
      'Clipboard source',
      () => {
        const graph = graphOf(frozen.copyPageId);
        const parentByRoot = new Map<string, string>();
        for (const { rootIds, themes, flexLayout } of frozen.parents) {
          const wrapper = createNode('frame', {
            children: {
              clipContent: false,
              ...(flexLayout !== undefined && { flexLayout }),
            },
            ...(themes && { themeOverrides: { overrides: { ...themes } } }),
          });
          graph.addNode(wrapper);
          for (const id of rootIds) parentByRoot.set(id, wrapper.id);
        }
        for (const member of frozen.componentNodes) {
          const { pageId, node } = member;
          const scene = graphOf(pageId);
          const parentId =
            node.parentId && scene.getNode(node.parentId)
              ? node.parentId
              : pageId === frozen.copyPageId
                ? parentByRoot.get(node.id)
                : undefined;
          scene.addNode(restoreNode(member), parentId, undefined, {
            preserveFractionalTransform: true,
          });
        }
        for (const item of frozen.items) {
          if (item.kind !== 'subtree') continue;
          for (const node of item.nodes) {
            const parentId =
              node.id === item.rootId
                ? parentByRoot.get(node.id)
                : node.parentId;
            graph.addNode(
              { ...node, parentId: parentId ?? null },
              parentId,
              undefined,
              {
                preserveFractionalTransform: true,
              },
            );
          }
        }
      },
    );
    if (!built.ok)
      throw new Error(built.error.message, { cause: built.error.cause });
    doc.componentRegistry.restoreRemovedSources(frozen.removedSources);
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

function freezeNode(
  reader: ClipboardTextReader,
  pageId: string,
  node: BaseNode,
): FrozenNode {
  if (!node.components.text) return { pageId, node };
  // The live text component's doc getter closes over the source store. Keep
  // only its properties and the copy-time ProseMirror body.
  const { text, ...components } = node.components;
  const { doc: _body, ...properties } = text;
  return {
    pageId,
    node: { ...node, components },
    text: { ...properties, doc: reader.json(text) },
  };
}

function restoreNode({ node, text }: FrozenNode): BaseNode {
  if (!text) return { ...node };
  return {
    ...node,
    components: {
      ...node.components,
      text: { ...text, doc: createStandaloneTextFragment(text.doc) },
    },
  };
}

function portableClipboardNode(
  context: Pick<ResolveSceneTargetInput, 'graph' | 'components' | 'pageId'>,
  node: BaseNode,
  sourceId: string | undefined,
): BaseNode {
  if (!sourceId) return node;
  let components = node.components;
  const overrides = components.instanceOverrides?.properties;
  if (
    overrides?.some(({ property }) => 'range' in property && property.range)
  ) {
    // deepCloneForest rewrites paths and values while preserving override order.
    const source =
      context.graph.getNode(sourceId)?.components.instanceOverrides?.properties;
    components = {
      ...components,
      instanceOverrides: {
        properties: overrides.flatMap(
          (entry, index) =>
            mapInstanceTextRange(
              context,
              sourceId,
              entry,
              'portable',
              source?.[index]?.layerPath,
            ) ?? [],
        ),
      },
    };
  }
  const sources = components.valueSources?.sources;
  if (
    components.text &&
    sources &&
    Object.keys(sources).some((key) => key.startsWith('fill-range:'))
  ) {
    const text = context.graph.getNode(sourceId)?.components.text;
    if (text)
      components = {
        ...components,
        valueSources: { sources: portableTextFillSources(text.doc, sources) },
      };
  }
  return components === node.components ? node : { ...node, components };
}
