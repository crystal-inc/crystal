import type { ProgramRegistry } from '@repo/engine/programs';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { ProgramDefinition } from '@repo/paint';
import type { CrystalWorkspace } from './CrystalWorkspace';
import type { ProjectionPrecision } from '../model/precision';
import {
  emptyDocument,
  parentKey,
  projectRenderScope,
  restrictToRenderScope,
  type RenderScope,
} from '../model/document';
import { canonicalProgramDefinition, programsById } from '../model/programs';
import type { CrystalDocument, CrystalNode } from '../model/types';
import { crystalNodeFromBaseNode } from './nodeConversion';
import { tokenSetsFromStore } from './tokensConversion';

/**
 * Appends one page's nodes to `into`, parents before children, siblings in
 * `getChildIds` order. Builds the page in one pass over local mutable copies
 * of `nodes` / `childOrder` (one copy each, not one per node — `withNode`'s
 * per-call copy would be O(n^2) over a page's node count) and assembles the
 * result once. `into` itself is never mutated.
 */
export function fromSceneGraph(
  graph: SceneGraphLike,
  pageId: string,
  into: CrystalDocument,
  onPrecisionLoss?: (id: string) => void,
  precision: ProjectionPrecision = 'exact',
): CrystalDocument {
  const nodes = new Map(into.nodes);
  const childOrder = new Map(into.childOrder);
  const stack: {
    key: ReturnType<typeof parentKey>;
    ids: readonly string[];
    next: number;
    order: string[];
  }[] = [];
  const pushChildren = (parentId: string | null) => {
    const ids = graph.getChildIds(parentId);
    if (!ids.length) return;
    const key = parentKey(pageId, parentId);
    stack.push({ key, ids, next: 0, order: [...(childOrder.get(key) ?? [])] });
  };
  pushChildren(null);
  while (stack.length) {
    const frame = stack[stack.length - 1]!;
    if (frame.next === frame.ids.length) {
      childOrder.set(frame.key, frame.order);
      stack.pop();
      continue;
    }
    const id = frame.ids[frame.next++]!;
    if (nodes.has(id)) continue;
    const node = graph.getNode(id);
    if (!node) continue;
    const rounded = onPrecisionLoss && (() => onPrecisionLoss(id));
    nodes.set(id, crystalNodeFromBaseNode(node, pageId, rounded, precision));
    frame.order.push(id);
    pushChildren(id);
  }
  return { ...into, nodes, childOrder };
}

/** One registry's canonical definitions, valid while its `version` holds: the
 * version moves with the write itself, so no reader sees a stale projection. */
const projectedPrograms = new WeakMap<
  ProgramRegistry,
  { version: number; programs: ReadonlyMap<string, ProgramDefinition> }
>();

/** The registry's valid definitions as the format holds them: canonical, in id order. */
export function programsFromRegistry(
  registry: ProgramRegistry,
): ReadonlyMap<string, ProgramDefinition> {
  const version = registry.version;
  const cached = projectedPrograms.get(registry);
  if (cached?.version === version) return cached.programs;
  const programs = programsById(
    registry.list().map(canonicalProgramDefinition),
  );
  projectedPrograms.set(registry, { version, programs });
  return programs;
}

type TokenStore = CrystalWorkspace['tokenStore'];
/** One store's projected Tokens, rebuilt when its canonical state or base font size moves.
 * Read outside a token write batch only: its version moves when the batch publishes. */
const projectedTokens = new WeakMap<
  TokenStore,
  {
    version: number;
    baseFontSize: number;
    tokens: ReturnType<typeof tokenSetsFromStore>;
  }
>();

function storeTokens(store: TokenStore): ReturnType<typeof tokenSetsFromStore> {
  const version = store.getStoreVersion();
  const baseFontSize = store.getBaseFontSize();
  const cached = projectedTokens.get(store);
  if (cached?.version === version && cached.baseFontSize === baseFontSize)
    return cached.tokens;
  const tokens = tokenSetsFromStore(store);
  projectedTokens.set(store, { version, baseFontSize, tokens });
  return tokens;
}

function workspaceMetadata(workspace: CrystalWorkspace): CrystalDocument {
  return {
    ...emptyDocument(),
    ...storeTokens(workspace.tokenStore),
    programs: programsFromRegistry(workspace.programs),
    pages: workspace.getPages().map((page) => ({
      id: page.id,
      name: page.name,
      ...(page.role ? { role: page.role } : {}),
    })),
  };
}

export function fromWorkspace(
  workspace: CrystalWorkspace,
  onPrecisionLoss?: (id: string) => void,
  precision: ProjectionPrecision = 'exact',
): CrystalDocument {
  let doc = workspaceMetadata(workspace);
  for (const page of workspace.getPages()) {
    doc = fromSceneGraph(
      page.sceneGraph,
      page.id,
      doc,
      onPrecisionLoss,
      precision,
    );
  }
  return doc;
}

/** Project the selected live nodes if each ID has one owner. When comparing to
 * a printed scope, stop at the first extra member or oversized child list. */
export function fromUnambiguousWorkspaceRenderScope(
  workspace: CrystalWorkspace,
  scope: RenderScope,
  onPrecisionLoss?: () => void,
  precision: ProjectionPrecision = 'exact',
  expected?: Pick<CrystalDocument, 'nodes' | 'childOrder'>,
): CrystalDocument | undefined {
  const metadata = workspaceMetadata(workspace);
  const nodePages = workspace.createNodePageLookup();
  const projected = new Map<string, CrystalNode>();
  let projectionRounded = false;
  const trackRounding =
    onPrecisionLoss &&
    (() => {
      projectionRounded = true;
    });
  let ambiguous = false;
  let exceedsExpectedScope = false;
  const node = (id: string) => {
    if (exceedsExpectedScope) return undefined;
    const previous = projected.get(id);
    if (previous) return previous;
    const owners = nodePages(id);
    // An id repeated across Yjs pages resolves through the full traversal below.
    if (owners.length > 1) ambiguous = true;
    const owner = owners[0];
    const value =
      owner === undefined
        ? undefined
        : workspace.getPage(owner)?.sceneGraph.getNode(id);
    // Stop before walking the new ancestor chain of a requested node that moved.
    const wanted = expected?.nodes.get(id);
    if (
      value &&
      wanted &&
      (wanted.pageId !== owner || wanted.parentId !== value.parentId)
    ) {
      exceedsExpectedScope = true;
      return undefined;
    }
    const found =
      owner !== undefined && value
        ? crystalNodeFromBaseNode(value, owner, trackRounding, precision)
        : undefined;
    if (found) projected.set(id, found);
    return found;
  };
  const content = projectRenderScope(
    metadata.pages,
    node,
    (key) => {
      if (exceedsExpectedScope) return undefined;
      const isPage = key.startsWith('page:');
      const id = key.slice(5);
      const pageId = isPage ? id : projected.get(id)?.pageId;
      const children =
        pageId === undefined
          ? undefined
          : workspace
              .getPage(pageId)
              ?.sceneGraph.getChildIds(isPage ? null : id);
      // Every visited node contributes its whole subtree. Page roots are filtered
      // to the selected islands, except on a request for the complete target page.
      if (
        expected &&
        (!isPage ||
          (!scope.rootIds.length &&
            pageId === (scope.pageId ?? metadata.pages[0]?.id)))
      ) {
        if (
          (!isPage && !expected.nodes.has(id)) ||
          (children?.length ?? 0) > (expected.childOrder.get(key)?.length ?? 0)
        ) {
          exceedsExpectedScope = true;
          return undefined;
        }
      }
      return children?.length ? children : undefined;
    },
    scope,
  );
  if (ambiguous || exceedsExpectedScope) return undefined;
  if (projectionRounded) onPrecisionLoss?.();
  return { ...metadata, ...content };
}

/** Project only the requested layout islands, preserving document-wide Tokens and Programs. */
export function fromWorkspaceRenderScope(
  workspace: CrystalWorkspace,
  scope: RenderScope,
  onPrecisionLoss?: () => void,
  precision: ProjectionPrecision = 'exact',
): CrystalDocument {
  const scoped = fromUnambiguousWorkspaceRenderScope(
    workspace,
    scope,
    onPrecisionLoss,
    precision,
  );
  if (scoped) return scoped;
  // The full traversal owns legacy ID precedence. Only its selected nodes
  // determine whether rounding prevents reuse of the live scene.
  const rounded = onPrecisionLoss && new Set<string>();
  const full = fromWorkspace(
    workspace,
    rounded && ((id) => rounded.add(id)),
    precision,
  );
  const canonical = restrictToRenderScope(full, scope);
  if (rounded) {
    for (const id of rounded) {
      if (canonical.nodes.has(id)) {
        onPrecisionLoss?.();
        break;
      }
    }
  }
  return canonical;
}
