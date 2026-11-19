import type { ProgramRegistry } from '@repo/engine/programs';
import type { SceneGraph } from '@repo/engine/scene';
import type { ProgramDefinition } from '@repo/paint';
import type { WorkspaceDoc } from '@repo/workspace';
import { emptyDocument, parentKey, projectRenderScope, restrictToRenderScope, type RenderScope } from '../model/document';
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
export function fromSceneGraph(graph: SceneGraph, pageId: string, into: CrystalDocument): CrystalDocument {
  const nodes = new Map(into.nodes);
  const childOrder = new Map(into.childOrder);
  const children = (parentId: string | null) => {
    const key = parentKey(pageId, parentId);
    const ids = graph.getChildIds(parentId);
    return { key, ids, next: 0, order: [...(childOrder.get(key) ?? [])] };
  };
  const stack = [children(null)];
  while (stack.length) {
    const frame = stack[stack.length - 1]!;
    if (frame.next === frame.ids.length) {
      if (frame.ids.length) childOrder.set(frame.key, frame.order);
      stack.pop();
      continue;
    }
    const id = frame.ids[frame.next++]!;
    if (nodes.has(id)) continue;
    const node = graph.getNode(id);
    if (!node) continue;
    nodes.set(id, crystalNodeFromBaseNode(node, pageId));
    frame.order.push(id);
    stack.push(children(id));
  }
  return { ...into, nodes, childOrder };
}

/** The registry's valid definitions as the format holds them: canonical, in id order. */
export function programsFromRegistry(registry: ProgramRegistry): ReadonlyMap<string, ProgramDefinition> {
  return programsById(registry.list().map(canonicalProgramDefinition));
}

function workspaceMetadata(workspace: WorkspaceDoc): CrystalDocument {
  const tokens = tokenSetsFromStore(workspace.tokenStore);
  return {
    ...emptyDocument(),
    ...tokens,
    programs: programsFromRegistry(workspace.programs),
    pages: workspace.getPages().map((page) => ({ id: page.id, name: page.name })),
  };
}

export function fromWorkspace(workspace: WorkspaceDoc): CrystalDocument {
  let doc = workspaceMetadata(workspace);
  for (const page of workspace.getPages()) doc = fromSceneGraph(page.sceneGraph, page.id, doc);
  return doc;
}

/** Project only the requested layout islands, preserving document-wide Tokens and Programs. */
export function fromWorkspaceRenderScope(workspace: WorkspaceDoc, scope: RenderScope, onPrecisionLoss?: () => void): CrystalDocument {
  const metadata = workspaceMetadata(workspace);
  const pages = workspace.getPages();
  const graphs = new Map(pages.map(page => [page.id, page.sceneGraph]));
  const projected = new Map<string, CrystalNode>();
  let ambiguous = false;
  const node = (id: string) => {
    const previous = projected.get(id);
    if (previous) return previous;
    let found: CrystalNode | undefined;
    for (const [pageId, graph] of graphs) {
      const value = graph.getNode(id);
      if (!value) continue;
      if (found) { ambiguous = true; break; }
      found = crystalNodeFromBaseNode(value, pageId, onPrecisionLoss);
    }
    if (found) projected.set(id, found);
    return found;
  };
  const content = projectRenderScope(metadata.pages, node, key => {
    const isPage = key.startsWith('page:');
    const id = key.slice(5);
    const pageId = isPage ? id : projected.get(id)?.pageId;
    const children = pageId === undefined ? undefined : graphs.get(pageId)?.getChildIds(isPage ? null : id);
    return children?.length ? children : undefined;
  }, scope);
  // The format's full traversal owns precedence for legacy colliding IDs.
  return ambiguous ? restrictToRenderScope(fromWorkspace(workspace), scope) : { ...metadata, ...content };
}
