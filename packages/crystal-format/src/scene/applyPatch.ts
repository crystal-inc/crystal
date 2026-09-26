import {
  canAcceptChildInGraph,
  createStandaloneTextFragment,
  type BaseNode,
  type NodeComponents,
  type OptionalComponentKey,
} from '@repo/engine/nodes';
import type { CollectionItem, CollectionKey, SceneGraph } from '@repo/engine/scene';
import type { TokenId } from '@repo/engine/tokens';
import { canonicalJsonStringify } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CrystalPatch, CrystalPatchOp } from '../diff/patch';
import { ATTR_SPECS, attrsFromComponents, componentsFromAttrs } from '../model/attrs';
import type { CrystalAttrs, CrystalNode, CrystalThemeGroup } from '../model/types';
import { baseNodeFromCrystalNode, crystalNodeFromBaseNode } from './nodeConversion';

export type ApplyAuthority = { readonly kind: 'user' } | { readonly kind: 'agent'; readonly ownedRoots: ReadonlySet<string> };

export interface ApplyRejection {
  readonly op: CrystalPatchOp;
  readonly id?: string;
  readonly reason:
    | 'not-owned'
    | 'cannot-accept-child'
    | 'missing-node'
    | 'missing-parent'
    | 'missing-page'
    | 'invalid-attrs'
    | 'id-collision'
    | 'engine-error'
    | 'not-allowed';
  readonly message: string;
}

export interface ApplyResult {
  readonly applied: number;
  readonly rejected: readonly ApplyRejection[];
  readonly createdRootIds: readonly string[];
}

export interface ApplyOptions {
  readonly label: string;
  readonly authority?: ApplyAuthority;
}

const COLLECTION_KEYS = new Set<keyof NodeComponents>(['fills', 'strokes', 'effects']);
const same = (a: unknown, b: unknown): boolean => canonicalJsonStringify(a ?? null) === canonicalJsonStringify(b ?? null);

/** Reads `components[key][key]` — every collection component nests its array under its own key. */
function collectionItemsOf<K extends CollectionKey>(components: NodeComponents, key: K): readonly CollectionItem<K>[] {
  const container = components[key] as { readonly [P in K]?: readonly CollectionItem<K>[] } | undefined;
  return container?.[key] ?? [];
}

class Writer {
  readonly rejected: ApplyRejection[] = [];
  readonly createdRoots: string[] = [];
  readonly rejectedIds = new Set<string>();
  applied = 0;

  constructor(
    private readonly workspace: WorkspaceDoc,
    private readonly authority: ApplyAuthority,
  ) {}

  reject(op: CrystalPatchOp, reason: ApplyRejection['reason'], message: string, id?: string): void {
    this.rejected.push(id === undefined ? { op, reason, message } : { op, id, reason, message });
    if (id !== undefined) this.rejectedIds.add(id);
  }

  graphOf(pageId: string): SceneGraph | undefined {
    return this.workspace.getPage(pageId)?.sceneGraph;
  }

  /** The page and graph holding `id`, searching every page. */
  locate(id: string): { pageId: string; graph: SceneGraph; node: BaseNode } | undefined {
    for (const page of this.workspace.getPages()) {
      const found = page.sceneGraph.getNode(id);
      if (found) return { pageId: page.id, graph: page.sceneGraph, node: found };
    }
    return undefined;
  }

  rootOf(graph: SceneGraph, id: string): string {
    let current = id;
    for (;;) {
      const parent = graph.getParent(current);
      if (!parent) return current;
      current = parent.id;
    }
  }

  /** Agent authority: the subtree root must be owned or created here. `null` parent = a new root, always allowed. */
  owned(graph: SceneGraph, id: string | null): boolean {
    if (this.authority.kind === 'user' || id === null) return true;
    const root = this.rootOf(graph, id);
    return this.authority.ownedRoots.has(root) || this.createdRoots.includes(root);
  }

  add(op: Extract<CrystalPatchOp, { op: 'add' }>): void {
    const { node } = op;
    const graph = this.graphOf(node.pageId);
    if (!graph) return this.reject(op, 'missing-page', `page "${node.pageId}" does not exist`, node.id);
    if (graph.getNode(node.id) || this.locate(node.id)) return this.reject(op, 'id-collision', `node "${node.id}" already exists`, node.id);
    const parent = node.parentId === null ? null : graph.getNode(node.parentId);
    if (node.parentId !== null && (!parent || this.rejectedIds.has(node.parentId))) return this.reject(op, 'missing-parent', `parent "${node.parentId}" is missing`, node.id);
    if (!this.owned(graph, node.parentId)) return this.reject(op, 'not-owned', `parent "${node.parentId}" is outside the agent's frames`, node.id);
    const built = baseNodeFromCrystalNode(node);
    if (built.diagnostics.length) return this.reject(op, 'invalid-attrs', built.diagnostics.map((d) => d.message).join('; '), node.id);
    if (parent && !canAcceptChildInGraph(graph, parent, built.node)) return this.reject(op, 'cannot-accept-child', `<${parent.type}> "${parent.id}" cannot contain <${node.type}> "${node.id}"`, node.id);
    try {
      graph.addNode(built.node, node.parentId, op.index);
    } catch (error) {
      return this.reject(op, 'engine-error', String(error), node.id);
    }
    if (node.parentId === null) this.createdRoots.push(node.id);
    this.applied += 1;
  }

  remove(op: Extract<CrystalPatchOp, { op: 'remove' }>): void {
    const found = this.locate(op.id);
    if (!found) return this.reject(op, 'missing-node', `node "${op.id}" does not exist`, op.id);
    if (!this.owned(found.graph, op.id)) return this.reject(op, 'not-owned', `"${op.id}" is outside the agent's frames`, op.id);
    found.graph.removeNode(op.id);
    this.applied += 1;
  }

  set(op: Extract<CrystalPatchOp, { op: 'set' }>): void {
    const found = this.locate(op.id);
    if (!found) return this.reject(op, 'missing-node', `node "${op.id}" does not exist`, op.id);
    if (!this.owned(found.graph, op.id)) return this.reject(op, 'not-owned', `"${op.id}" is outside the agent's frames`, op.id);
    const { graph, node } = found;
    const before = crystalNodeFromBaseNode(node, found.pageId);
    const merged: Record<string, unknown> = { ...before.attrs, ...op.attrs };
    for (const key of op.unset) delete merged[key];
    const built = componentsFromAttrs(node.type, merged as CrystalAttrs, null);
    if (built.diagnostics.length) return this.reject(op, 'invalid-attrs', built.diagnostics.map((d) => d.message).join('; '), op.id);
    const after = attrsFromComponents(node.type, built.name, built.components);
    const dirty = new Set<keyof NodeComponents>();
    for (const spec of ATTR_SPECS) {
      const a = before.attrs[spec.attr];
      const b = after[spec.attr];
      if ((a === undefined) !== (b === undefined) || (a !== undefined && !same(a, b))) dirty.add(spec.component);
    }
    if (built.name !== node.name) graph.updateNode(op.id, { name: built.name });
    for (const key of dirty) {
      const next = built.components[key];
      if (COLLECTION_KEYS.has(key)) {
        const collectionKey = key as CollectionKey;
        graph.replaceCollectionItems(op.id, collectionKey, collectionItemsOf(built.components, collectionKey));
      } else if (key === 'text') {
        const { doc: _doc, ...container } = next as NonNullable<NodeComponents['text']>;
        graph.updateComponent(op.id, 'text', container);
      } else if (next === undefined) {
        graph.removeComponent(op.id, key as OptionalComponentKey);
      } else {
        graph.updateComponent(op.id, key, next as never);
      }
    }
    this.applied += 1;
  }

  text(op: Extract<CrystalPatchOp, { op: 'text' }>): void {
    const found = this.locate(op.id);
    if (!found) return this.reject(op, 'missing-node', `node "${op.id}" does not exist`, op.id);
    if (found.node.type !== 'text') return this.reject(op, 'invalid-attrs', `"${op.id}" is not a Text node`, op.id);
    if (!this.owned(found.graph, op.id)) return this.reject(op, 'not-owned', `"${op.id}" is outside the agent's frames`, op.id);
    found.graph.updateComponent(op.id, 'text', { doc: createStandaloneTextFragment(op.doc) });
    this.applied += 1;
  }

  move(op: Extract<CrystalPatchOp, { op: 'move' }>): void {
    const found = this.locate(op.id);
    if (!found) return this.reject(op, 'missing-node', `node "${op.id}" does not exist`, op.id);
    const target = this.graphOf(op.pageId);
    if (!target) return this.reject(op, 'missing-page', `page "${op.pageId}" does not exist`, op.id);
    const parent = op.parentId === null ? null : target.getNode(op.parentId);
    if (op.parentId !== null && !parent) return this.reject(op, 'missing-parent', `parent "${op.parentId}" is missing`, op.id);
    if (parent && (parent.id === op.id || target.getAncestors(parent.id).some((a) => a.id === op.id))) {
      return this.reject(op, 'missing-parent', `cannot move "${op.id}" into its own subtree`, op.id);
    }
    if (!this.owned(found.graph, op.id) || !this.owned(target, op.parentId)) return this.reject(op, 'not-owned', `"${op.id}" or its destination is outside the agent's frames`, op.id);
    if (parent && !canAcceptChildInGraph(target, parent, found.node)) return this.reject(op, 'cannot-accept-child', `<${parent.type}> "${parent.id}" cannot contain "${op.id}"`, op.id);
    try {
      if (target === found.graph) {
        found.graph.moveNode(op.id, op.parentId, Math.max(0, Math.min(op.index, found.graph.getChildIds(op.parentId).length)));
      } else {
        // Cross-page: re-create the subtree in the target graph, parents first, then remove it from the source.
        const subtree: CrystalNode[] = [];
        const visit = (id: string): void => {
          const current = found.graph.getNode(id);
          if (!current) return;
          subtree.push(crystalNodeFromBaseNode(current, op.pageId));
          for (const child of found.graph.getChildIds(id)) visit(child);
        };
        visit(op.id);
        found.graph.removeNode(op.id);
        subtree.forEach((subtreeNode, i) => {
          const built = baseNodeFromCrystalNode(i === 0 ? { ...subtreeNode, parentId: op.parentId } : subtreeNode);
          target.addNode(built.node, i === 0 ? op.parentId : subtreeNode.parentId, i === 0 ? op.index : undefined);
        });
      }
    } catch (error) {
      return this.reject(op, 'engine-error', String(error), op.id);
    }
    this.applied += 1;
  }

  reorder(op: Extract<CrystalPatchOp, { op: 'reorder' }>): void {
    const graph = this.graphOf(op.pageId);
    if (!graph) return this.reject(op, 'missing-page', `page "${op.pageId}" does not exist`);
    if (op.parentId !== null && !graph.getNode(op.parentId)) return this.reject(op, 'missing-parent', `parent "${op.parentId}" is missing`, op.parentId);
    const current = graph.getChildIds(op.parentId);
    if (this.authority.kind === 'agent' && !current.every((id) => this.owned(graph, id))) {
      return this.reject(op, 'not-owned', "reorder touches frames outside the agent's ownership", op.parentId ?? undefined);
    }
    const kept = op.order.filter((id) => current.includes(id));
    const final = [...kept, ...current.filter((id) => !kept.includes(id))];
    final.forEach((id, index) => {
      if (graph.getChildIds(op.parentId)[index] !== id) graph.moveNode(id, op.parentId, index);
    });
    this.applied += 1;
  }

  page(op: Extract<CrystalPatchOp, { op: 'page' }>): void {
    if (op.action === 'add') {
      if (this.workspace.getPage(op.id)) return this.reject(op, 'id-collision', `page "${op.id}" already exists`, op.id);
      this.workspace.addPage(op.name, { id: op.id });
    } else if (op.action === 'rename') {
      if (!this.workspace.getPage(op.id)) return this.reject(op, 'missing-page', `page "${op.id}" does not exist`, op.id);
      this.workspace.renamePage(op.id, op.name);
    } else {
      if (this.authority.kind === 'agent') return this.reject(op, 'not-allowed', 'an agent may not remove a page', op.id);
      if (!this.workspace.getPage(op.id)) return this.reject(op, 'missing-page', `page "${op.id}" does not exist`, op.id);
      this.workspace.removePage(op.id);
    }
    this.applied += 1;
  }

  tokenSet(op: Extract<CrystalPatchOp, { op: 'tokenSet' }>): void {
    const store = this.workspace.tokenStore;
    if (op.action === 'add') {
      const result = store.addSet({ id: op.set.id, name: op.set.name, tokens: {} }, { status: op.set.status });
      if (!result.ok) return this.reject(op, 'engine-error', `token set "${op.set.id}": ${JSON.stringify(result)}`, op.set.id);
      for (const token of op.set.tokens) this.token({ op: 'token', action: 'set', setId: op.set.id, token });
    } else if (op.action === 'remove') {
      store.removeSet(op.id);
    } else if (op.action === 'update') {
      if (op.name !== undefined) store.updateSet(op.id, { name: op.name });
      if (op.status !== undefined) store.setTokenSetStatus(op.id, op.status);
    } else {
      const result = store.reorderSets(op.order);
      if (!result.ok) return this.reject(op, 'engine-error', `token set reorder: ${JSON.stringify(result)}`);
    }
    this.applied += 1;
  }

  token(op: Extract<CrystalPatchOp, { op: 'token' }>): void {
    const store = this.workspace.tokenStore;
    const path = op.action === 'set' ? op.token.path : op.path;
    const located = store.getTokenAtPath(op.setId, path);
    if (located.kind === 'TokenNameConflict') return this.reject(op, 'engine-error', `token "${path}" is ambiguous in set "${op.setId}"`, `${op.setId}/${path}`);
    if (op.action === 'remove') {
      if (located.kind === 'Found') store.removeToken(located.tokenId);
      this.applied += 1;
      return;
    }
    const tokenId: TokenId = located.kind === 'Found' ? located.tokenId : store.allocateTokenIdentities(1)[0]!;
    const name = path.slice(path.lastIndexOf('.') + 1);
    const result = store.setToken(op.setId, tokenId, {
      path,
      name,
      type: op.token.type,
      value: op.token.value,
      ...(op.token.description === undefined ? {} : { description: op.token.description }),
    });
    if (!result.ok) return this.reject(op, 'engine-error', `token "${path}": ${JSON.stringify(result)}`, `${op.setId}/${path}`);
    this.applied += 1;
  }

  themes(op: Extract<CrystalPatchOp, { op: 'themes' }>): void {
    const store = this.workspace.tokenStore;
    const wanted = new Map<string, CrystalThemeGroup>(op.groups.map((g) => [g.id, g]));
    for (const [id, group] of store.getTokenThemeGroups()) {
      if (wanted.has(id)) continue;
      for (const themeId of group.themeIds) store.removeTokenTheme(themeId);
      store.removeTokenThemeGroup(id);
    }
    for (const group of op.groups) {
      const themeIds = group.themes.map((t) => t.id);
      if (store.getTokenThemeGroup(group.id)) store.updateTokenThemeGroup(group.id, { name: group.name, themeIds });
      else store.addTokenThemeGroup({ id: group.id, name: group.name, themeIds });
      for (const theme of group.themes) {
        const sets = Object.entries(theme.sets).map(([setId, status]) => ({ setId, status }));
        if (store.getTokenTheme(theme.id)) store.updateTokenTheme(theme.id, { name: theme.name, groupId: group.id, sets });
        else store.addTokenTheme({ id: theme.id, name: theme.name, groupId: group.id, sets });
      }
      if (group.activeThemeId === null) store.clearActiveTokenTheme(group.id);
      else store.setActiveTokenTheme(group.id, group.activeThemeId);
    }
    this.applied += 1;
  }
}

export async function applyPatch(workspace: WorkspaceDoc, patch: CrystalPatch, options: ApplyOptions): Promise<ApplyResult> {
  const writer = new Writer(workspace, options.authority ?? { kind: 'user' });
  await workspace.atomic(options.label, () => {
    for (const op of patch) {
      switch (op.op) {
        case 'baseFontSize':
          workspace.tokenStore.setBaseFontSize(op.value);
          writer.applied += 1;
          break;
        case 'page':
          writer.page(op);
          break;
        case 'add':
          writer.add(op);
          break;
        case 'remove':
          writer.remove(op);
          break;
        case 'set':
          writer.set(op);
          break;
        case 'text':
          writer.text(op);
          break;
        case 'move':
          writer.move(op);
          break;
        case 'reorder':
          writer.reorder(op);
          break;
        case 'tokenSet':
          writer.tokenSet(op);
          break;
        case 'token':
          writer.token(op);
          break;
        case 'themes':
          writer.themes(op);
          break;
      }
    }
  });
  return { applied: writer.applied, rejected: writer.rejected, createdRootIds: writer.createdRoots };
}
