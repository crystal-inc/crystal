import type { WritableCrystalWorkspace } from './CrystalWorkspace';
import {
  canAcceptChildInGraph,
  carriesComponentCycleInGraph,
  hasComponent,
  createStandaloneTextFragment,
  nodeNameProblem,
  normalizeTransformForWrite,
  type BaseNode,
  type ComponentPropertiesComponent,
  type NodeComponents,
  type OptionalComponentKey,
  type TransformComponent,
} from '@repo/engine/nodes';
import {
  getVariantsOf,
  type CollectionItem,
  type CollectionKey,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { placeRightOfContent, resizeNodeGeometry } from '@repo/engine/geometry';
import {
  repairComponentSet,
  resizeContainerContents,
} from '@repo/engine/operations';
import type { TokenId, TokenSetStatus } from '@repo/engine/tokens';
import { validateProgramDefinition } from '@repo/paint';
import {
  AtomicError,
  DeclaredValueSourcesRejectedError,
  componentSetLookup,
  consumerAddressKey,
  nodeValueSourceConsumers,
  writesComponentSource,
  captureValueSourceResolutions,
  consumersInTokenThemeScope,
  reconcileValueSources,
  reconcileValueSourcesInSlices,
  type ConsumerAddress,
  type ValueSourceInvalidation,
  type ValueSourceResolutionSnapshot,
} from '@repo/workspace';
import {
  writeInSlices,
  type SliceWriter,
  type WriteSlices,
} from '@repo/workspace/operations';
import {
  opNodeId,
  type CrystalPatch,
  type CrystalPatchOp,
} from '../diff/patch';
import {
  writeScopeAllows,
  type TokenSetWriteGrant,
  type TokenWriteScope,
} from '../diff/writeScope';
import { reorderedSiblings, unmovedIds } from '../diff/reorder';
import {
  ATTR_SPECS,
  attrsFromComponents,
  componentsFromAttrs,
} from '../model/attrs';
import { canonicalString, sameCanonical as same } from '../model/canonical';
import type { CrystalAttrs, CrystalThemeGroup } from '../model/types';
import {
  baseNodeFromCrystalNode,
  crystalNodeFromBaseNode,
} from './nodeConversion';

/**
 * An agent may never remove a page. Frame or Token Set assignments restrict
 * writes to those grants; omitting both leaves the agent unrestricted.
 *
 * It also decides what a `set` of `w` / `h` means. An agent states an edit, so
 * the resize carries the node's vertices and contents, as in the editor. A
 * user's patch is a `diff` to a known document (an Undo, an import, a scratch
 * scene), so it is written exactly: geometry it leaves out is already right.
 */
export type ApplyAuthority =
  | { readonly kind: 'user' }
  | {
      readonly kind: 'agent';
      readonly scopeRootId?: string;
      readonly scopeRootIds?: readonly string[];
      readonly scopeTokenSets?: readonly TokenSetWriteGrant[];
    };

export interface ApplyRejection {
  readonly op: CrystalPatchOp;
  readonly id?: string;
  readonly reason:
    | 'cannot-accept-child'
    | 'missing-node'
    | 'missing-parent'
    | 'missing-page'
    | 'invalid-attrs'
    | 'id-collision'
    | 'engine-error'
    | 'not-allowed'
    | 'outside-scope';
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
  /**
   * Write the ops in slices that yield between them, so a large patch never
   * holds the thread. Still one action (one undo step, one update out), with
   * the same document and result as an unsliced apply.
   */
  readonly slices?: WriteSlices;
  /** Stage a file's resources in the same atomic as its nodes, also on a repaired attempt. */
  readonly stageImportResources?: () => Promise<void>;
}

const COLLECTION_KEYS = new Set<keyof NodeComponents>([
  'fills',
  'strokes',
  'effects',
]);
/** Components that change `canAcceptChild`'s answer for a node as a parent or as a child. */
/**
 * The attributes that state a node's own box (and the vertices that live in
 * it): a node whose patch writes one of them decides its box itself, so a
 * container resized in the same patch leaves it, and what it holds, alone.
 */
const BOX_ATTRS: ReadonlySet<string> = new Set([
  ...ATTR_SPECS.filter((spec) => spec.component === 'transform').map(
    (spec) => spec.attr,
  ),
  'subPaths',
  'points',
]);

const PLACEMENT_COMPONENTS = new Set<keyof NodeComponents>([
  'instance',
  'componentSet',
  'componentVariant',
]);

/** What an instance puts into its slots, and what a set's slots show by default. */
const SWAP_COMPONENTS = new Set<keyof NodeComponents>([
  'instance',
  'instanceOverrides',
  'componentProperties',
  'componentPropertyDefs',
  'componentPropertyRefs',
]);

/** Reads `components[key][key]`: every collection component nests its array under its own key. */
function collectionItemsOf<K extends CollectionKey>(
  components: NodeComponents,
  key: K,
): readonly CollectionItem<K>[] {
  const container = components[key] as
    { readonly [P in K]?: readonly CollectionItem<K>[] } | undefined;
  return container?.[key] ?? [];
}

/**
 * The text prints a collection item's `referenceId` only when the node binds
 * to it (see `printedItems` in `model/attrs.ts`), so an item written back from
 * the text usually arrives without one. It is the item that sat at the same
 * position: give it that item's stored id, so an edit through the text keeps
 * the identity bindings, instance overrides and concurrent edits address. An
 * id the incoming items name themselves is never handed to a second item.
 */
function withCarriedItemIds<K extends CollectionKey>(
  stored: readonly CollectionItem<K>[],
  incoming: readonly CollectionItem<K>[],
): readonly CollectionItem<K>[] {
  const used = new Set(
    incoming.flatMap((item) =>
      item.referenceId === undefined ? [] : [item.referenceId],
    ),
  );
  return incoming.map((item, index) => {
    const carried = stored[index]?.referenceId;
    if (
      item.referenceId !== undefined ||
      carried === undefined ||
      used.has(carried)
    )
      return item;
    used.add(carried);
    return { ...item, referenceId: carried };
  });
}

function opSubjectId(op: CrystalPatchOp): string | undefined {
  const node = opNodeId(op);
  if (node !== null) return node;
  switch (op.op) {
    case 'page':
      return op.id;
    case 'tokenSet':
      return op.action === 'add'
        ? op.set.id
        : op.action === 'reorder'
          ? undefined
          : op.id;
    case 'token':
      return op.setId;
    case 'reorder':
      return op.parentId ?? undefined;
    case 'program':
      return op.id;
    default:
      return undefined;
  }
}

class Writer {
  readonly rejected: ApplyRejection[] = [];
  readonly createdRoots: string[] = [];
  /**
   * Ids whose own `add` op in THIS patch was rejected, never created, so a
   * later `add` naming one as `parentId` is genuinely missing its parent.
   * Deliberately narrower than "every rejected id": a `set`/`move`/`text`/…
   * rejection on an EXISTING node leaves that node exactly as it was, so it
   * remains a perfectly valid parent for a later `add` and must not land
   * here, and neither should a token's composite `setId/path` key, which
   * lives in a different namespace entirely.
   */
  readonly notCreated = new Set<string>();
  /** Page roots an agent added without `x` or `y`, in patch order, to place once the patch is written. */
  /** Page roots an agent added without a position, until the patch positions them. */
  private readonly unpositionedRoots = new Set<string>();
  /**
   * Per-op state left by `prepareTokenSetRenames` for a `tokenSet update` op
   * that carries a `name`: the set's ORIGINAL name (to restore if the FINAL
   * rename below is rejected: the document must never keep the set parked
   * on a `crystal-tmp-…` placeholder) and whether the pre-pass's OWN attempt
   * to park it there failed. Keyed by the exact op object (`applyPatch`'s
   * `patch` array is walked by both the pre-pass and the main loop without
   * ever being copied), so two update ops on the same set id in one patch
   * (unusual, but not excluded by the type) cannot be confused with each other.
   */
  readonly renamePreps = new Map<
    CrystalPatchOp,
    { readonly originalName: string; readonly tempRenameFailed: boolean }
  >();
  applied = 0;
  readonly changedTokenPaths = new Set<string>();
  readonly writtenNodes = new Set<string>();
  /** Nodes this patch adds or whose box it writes: see `prepareBoxOwners`. */
  private readonly boxOwners = new Set<string>();
  readonly tokenScopeRoots = new Set<string>();
  /**
   * Nodes whose bindings this patch authored: an added node (`null`, every
   * binding is new) or one whose sources it set, with the sources it had
   * before the patch by page-independent slot.
   */
  readonly declaringNodes = new Map<
    string,
    ReadonlyMap<string, string> | null
  >();
  /** The ops that wrote each declaring node's bindings, in patch order. */
  readonly declaringOps = new Map<string, CrystalPatchOp[]>();
  /** The binding slots each operation introduced or changed. */
  readonly declaringSlots = new Map<CrystalPatchOp, ReadonlySet<string>>();
  /** Component sets this patch took a variant from, to repair once it is written. */
  private readonly setsLosingVariants = new Set<string>();
  /** The component sets before the patch: a swap to one it removes still names a set. */
  private readonly setsBefore: ReadonlySet<string>;
  tokenContextChanged = false;
  tokenEnvironmentChanged = false;

  private readonly workspace: WritableCrystalWorkspace;
  private readonly authority: ApplyAuthority;
  /** Library pages a patch added that this document already had, to the one it keeps. */
  private readonly pageAliases = new Map<string, string>();
  private readonly nodePages: (id: string) => readonly string[];

  constructor(workspace: WritableCrystalWorkspace, authority: ApplyAuthority) {
    this.workspace = workspace;
    this.authority = authority;
    this.nodePages = workspace.createNodePageLookup();
    this.setsBefore = new Set(
      workspace.componentRegistry
        .getAllComponentSets()
        .map(({ address }) => address.nodeId),
    );
  }

  reject(
    op: CrystalPatchOp,
    reason: ApplyRejection['reason'],
    message: string,
    id?: string,
  ): void {
    this.rejected.push(
      id === undefined ? { op, reason, message } : { op, id, reason, message },
    );
  }

  /** Yjs can restore a name already present in an exported document. */
  private authoredNameProblem(name: string): string | null {
    return this.authority.kind === 'user' && this.workspace.backend === 'yjs'
      ? null
      : nodeNameProblem(name);
  }

  /** A page a patch names, through the alias an added library page took. */
  pageOf(pageId: string) {
    return this.workspace.getPage(this.pageAliases.get(pageId) ?? pageId);
  }

  graphOf(pageId: string): SceneGraphLike | undefined {
    return this.pageOf(pageId)?.sceneGraph;
  }

  /** The first page (in page order) whose graph holds `id`, as this transaction sees it. */
  locate(
    id: string,
  ): { pageId: string; graph: SceneGraphLike; node: BaseNode } | undefined {
    for (const pageId of this.nodePages(id)) {
      const graph = this.graphOf(pageId);
      const found = graph?.getNode(id);
      if (graph && found) return { pageId, graph, node: found };
    }
    return undefined;
  }

  readonly parentOf = (id: string): string | null | undefined =>
    this.locate(id)?.node.parentId;

  private scopeRoot(): string | readonly string[] | null {
    if (this.authority.kind !== 'agent') return null;
    return (
      this.authority.scopeRootIds ??
      this.authority.scopeRootId ??
      (this.authority.scopeTokenSets === undefined ? null : [])
    );
  }

  private tokenWriteScope(): TokenWriteScope | undefined {
    if (this.authority.kind !== 'agent') return undefined;
    const store = this.workspace.tokenStore;
    const programs = this.workspace.programs;
    return {
      // Without grants every Token Set still takes additions; the scope also answers for programs.
      grants: this.authority.scopeTokenSets ?? [],
      hasProgram: (id) => programs.has(id),
      hasSet: (id) => store.getSet(id) !== undefined,
      // Ambiguous paths are existing content too; an additive grant must never overwrite them.
      hasToken: (setId, path) =>
        store.getTokenAtPath(setId, path).kind !== 'Missing',
    };
  }

  /**
   * One op's unexpected engine throw is that op's rejection, never the whole patch's:
   * an escaping error would roll the entire atomic back. (A throw part-way through an
   * op can leave that op's earlier writes in place (Yjs has no nested rollback) so
   * each op validates before it writes, and this guard is the backstop.)
   */
  dispatchGuarded(op: CrystalPatchOp): void {
    try {
      this.dispatch(op);
    } catch (error) {
      this.reject(
        op,
        'engine-error',
        error instanceof Error ? error.message : String(error),
        opNodeId(op) ?? undefined,
      );
    }
  }

  /**
   * The page graph whose transaction `op` may share with its neighbours. Adding a
   * node and rewriting one's attributes or text read and write only that page, so
   * a run of them is one transaction. Every other op keeps a transaction of its
   * own: a page op registers its page only when it commits, a token op is read
   * back through the store's published state, and a move, removal or reorder may
   * reach across pages or rewrite a whole sibling chain.
   */
  batchGraphOf(op: CrystalPatchOp): SceneGraphLike | undefined {
    switch (op.op) {
      case 'add':
        return this.graphOf(op.node.pageId);
      case 'set':
      case 'text':
        return this.locate(op.id)?.graph;
      default:
        return undefined;
    }
  }

  dispatch(op: CrystalPatchOp): void {
    const scopeRoot = this.scopeRoot();
    if (
      scopeRoot !== null &&
      !writeScopeAllows(op, scopeRoot, this.parentOf, this.tokenWriteScope())
    ) {
      const target =
        typeof scopeRoot === 'string'
          ? `frame "${scopeRoot}"`
          : scopeRoot.length > 0
            ? `frames ${scopeRoot.map((id) => `"${id}"`).join(', ')}`
            : 'assigned frames';
      return this.reject(
        op,
        'outside-scope',
        `outside the ${target} and Token Set grants this agent may write in`,
        opSubjectId(op),
      );
    }
    switch (op.op) {
      case 'baseFontSize':
        this.workspace.tokenStore.setBaseFontSize(op.value);
        this.tokenEnvironmentChanged = true;
        this.applied += 1;
        return;
      case 'page':
        return this.page(op);
      case 'add':
        return this.add(op);
      case 'remove':
        return this.remove(op);
      case 'set':
        return this.set(op);
      case 'text':
        return this.text(op);
      case 'move':
        return this.move(op);
      case 'reorder':
        return this.reorder(op);
      case 'tokenSet':
        return this.tokenSet(op);
      case 'token':
        return this.token(op);
      case 'themes':
        return this.themes(op);
      case 'program':
        return this.program(op);
    }
  }

  /**
   * Writes one program definition into the file's registry, or removes one. A
   * definition is validated before anything is written, so a refused one leaves the
   * registry as it was (`invalid-attrs`); removing an absent program changes nothing.
   */
  program(op: Extract<CrystalPatchOp, { op: 'program' }>): void {
    const registry = this.workspace.programs;
    if (op.action === 'remove') {
      registry.remove(op.id);
      this.applied += 1;
      return;
    }
    if (op.definition.id !== op.id) {
      return this.reject(
        op,
        'invalid-attrs',
        `program "${op.id}": the definition's id is "${op.definition.id}"`,
        op.id,
      );
    }
    const valid = validateProgramDefinition(op.definition);
    if (!valid.ok)
      return this.reject(
        op,
        'invalid-attrs',
        `program "${op.id}": ${valid.errors.join('; ')}`,
        op.id,
      );
    registry.upsert(op.definition);
    this.applied += 1;
  }

  add(op: Extract<CrystalPatchOp, { op: 'add' }>): void {
    const { node } = op;
    const rejectAdd = (
      reason: ApplyRejection['reason'],
      message: string,
    ): void => {
      this.notCreated.add(node.id);
      this.reject(op, reason, message, node.id);
    };
    const graph = this.graphOf(node.pageId);
    if (!graph)
      return rejectAdd('missing-page', `page "${node.pageId}" does not exist`);
    // An id already live in SOME graph is a genuine collision: the node it names exists,
    // so it is NOT "not created" and stays a valid parent for anything that references it.
    if (this.nodePages(node.id).length > 0)
      return this.reject(
        op,
        'id-collision',
        `node "${node.id}" already exists`,
        node.id,
      );
    const parent = node.parentId === null ? null : graph.getNode(node.parentId);
    if (
      node.parentId !== null &&
      (!parent || this.notCreated.has(node.parentId))
    )
      return rejectAdd(
        'missing-parent',
        `parent "${node.parentId}" is missing`,
      );
    const built = baseNodeFromCrystalNode(node);
    const problems = built.diagnostics.map((d) => d.message);
    const nameProblem = this.authoredNameProblem(built.node.name);
    if (nameProblem) problems.push(nameProblem);
    if (problems.length) return rejectAdd('invalid-attrs', problems.join('; '));
    if (parent && !canAcceptChildInGraph(graph, parent, built.node))
      return rejectAdd(
        'cannot-accept-child',
        `<${parent.type}> "${parent.id}" cannot contain <${node.type}> "${node.id}"`,
      );
    if (this.carriesCycle(graph, built.node))
      return rejectAdd(
        'cannot-accept-child',
        `"${node.id}" would show a component inside itself`,
      );
    if (
      node.parentId === null &&
      this.refusesLibraryRoot(node.pageId, built.node)
    )
      return rejectAdd(
        'not-allowed',
        'only component sets belong directly under <Components>',
      );
    try {
      graph.addNode(built.node, node.parentId, Math.max(0, op.index));
    } catch (error) {
      return rejectAdd('engine-error', String(error));
    }
    this.writtenNodes.add(node.id);
    this.declaringNodes.set(node.id, null);
    this.declaringOps.set(node.id, [op]);
    if (
      built.node.components.valueSources ||
      built.node.components.instanceOverrides
    ) {
      this.declaringSlots.set(
        op,
        new Set(slotSources(node.pageId, built.node).keys()),
      );
    }
    if (node.parentId === null) {
      this.createdRoots.push(node.id);
      if (
        this.authority.kind === 'agent' &&
        node.attrs.x === undefined &&
        node.attrs.y === undefined
      ) {
        this.unpositionedRoots.add(node.id);
      }
    }
    this.applied += 1;
  }

  /**
   * Places each page root an agent added without a position the way web import
   * places a capture: right of the page's content, or centred on the origin of an
   * empty page. Content is what the page held plus every root the patch placed
   * explicitly; each placed root then counts as content for the next one. A
   * root the patch later gave a position, or moved under a parent, is left
   * where it is; one moved to another page is placed on that page.
   */
  private placeUnpositionedRoots(): void {
    const pending = new Set(this.unpositionedRoots);
    for (const id of this.unpositionedRoots) {
      pending.delete(id);
      const found = this.locate(id);
      if (!found || found.node.parentId !== null) continue;
      const { graph, node } = found;
      const { width, height } = node.components.transform;
      const content = graph
        .getRootIds()
        .filter((rootId) => rootId !== id && !pending.has(rootId));
      graph.updateComponent(
        id,
        'transform',
        placeRightOfContent(graph, { width, height }, content),
      );
    }
  }

  /** An agent may not swap a component into itself; an import keeps what its file holds. */
  private carriesCycle(graph: SceneGraphLike, node: BaseNode): boolean {
    return (
      this.authority.kind === 'agent' &&
      carriesComponentCycleInGraph(graph, node)
    );
  }

  remove(op: Extract<CrystalPatchOp, { op: 'remove' }>): void {
    const found = this.locate(op.id);
    if (!found)
      return this.reject(
        op,
        'missing-node',
        `node "${op.id}" does not exist`,
        op.id,
      );
    const { graph, node } = found;
    graph.removeNode(op.id);
    this.noteVariantLeaving(node);
    this.applied += 1;
  }

  /** `node`, as it was before this patch took it out of the set it stood in. */
  private noteVariantLeaving(node: BaseNode): void {
    if (hasComponent(node, 'componentVariant') && node.parentId !== null)
      this.setsLosingVariants.add(node.parentId);
  }

  /**
   * What the patch decides as a whole, once every op is written: a default
   * variant it names itself stands, and a root is placed beside its final size.
   */
  completeStructure(): void {
    this.repairComponentSets();
    this.placeUnpositionedRoots();
  }

  /**
   * An agent takes a variant out as the editor does: the component stays whole,
   * also around a variant the agent may only write inside. A user's patch
   * states the component's default too, and is written exactly.
   */
  private repairComponentSets(): void {
    if (this.authority.kind !== 'agent') return;
    for (const setId of this.setsLosingVariants) {
      const found = this.locate(setId);
      if (!found || !hasComponent(found.node, 'componentSet')) continue;
      const { graph } = found;
      const variants = getVariantsOf(setId, (id) => graph.getChildren(id));
      if (repairComponentSet(graph, setId, variants))
        this.tokenScopeRoots.add(setId);
    }
  }

  set(op: Extract<CrystalPatchOp, { op: 'set' }>): void {
    const found = this.locate(op.id);
    if (!found)
      return this.reject(
        op,
        'missing-node',
        `node "${op.id}" does not exist`,
        op.id,
      );
    const { graph, node } = found;
    if (['x', 'y'].some((key) => key in op.attrs || op.unset.includes(key)))
      this.unpositionedRoots.delete(op.id);
    const before = crystalNodeFromBaseNode(node, found.pageId);
    const merged: Record<string, unknown> = { ...before.attrs, ...op.attrs };
    for (const key of op.unset) delete merged[key];
    const built = componentsFromAttrs(node.type, merged as CrystalAttrs, null);
    const problems = built.diagnostics.map((d) => d.message);
    const nameProblem =
      built.name !== node.name ? this.authoredNameProblem(built.name) : null;
    if (nameProblem) problems.push(nameProblem);
    if (problems.length)
      return this.reject(op, 'invalid-attrs', problems.join('; '), op.id);
    const resizes =
      this.authority.kind === 'agent' &&
      ['w', 'h'].some((key) => key in op.attrs || op.unset.includes(key));
    // The box as the graph stores it (rounded, for most types): what a path's
    // vertices and a container's contents are fitted to.
    const nextTransform = normalizeTransformForWrite(
      node.type,
      built.components.transform,
    );
    // A Path's or polyline's vertices live in its box: resizing the box rescales them,
    // as every editor resize does, unless this op writes the geometry itself.
    if (resizes && !('subPaths' in op.attrs) && !('points' in op.attrs)) {
      const resized = resizeNodeGeometry(node, nextTransform);
      if (resized?.path) built.components.path = resized.path;
      if (resized?.points) built.components.points = resized.points;
    }
    // What the node holds follows its box as an editor resize moves it: a group
    // scales it, a frame without auto layout reflows it by its constraints.
    // Read before the node's own box is written.
    const contents = resizes
      ? resizeContainerContents(graph, op.id, nextTransform, {
          ownsBox: (id) => this.boxOwners.has(id),
        })
      : null;
    const after = attrsFromComponents(node.type, built.name, built.components);
    // Gaining or losing `of` / `ofSet` changes which creation defaults the text leaves
    // out (an instance's `overrides: []`), so the stored node is reprinted against the
    // rebuilt one's defaults: a component that differs only from the other kind's
    // defaults is still written, never left behind.
    const wasInstance = node.components.instance !== undefined;
    const isInstance = built.components.instance !== undefined;
    const beforeAttrs =
      wasInstance === isInstance
        ? before.attrs
        : attrsFromComponents(
            node.type,
            node.name,
            node.components,
            undefined,
            isInstance,
          );
    const dirty = new Set<keyof NodeComponents>();
    for (const spec of ATTR_SPECS) {
      const a = beforeAttrs[spec.attr];
      const b = after[spec.attr];
      if (
        (a === undefined) !== (b === undefined) ||
        (a !== undefined && !same(a, b))
      )
        dirty.add(spec.component);
    }
    // A component-system marker decides where the node may sit and what it may hold, so
    // changing one re-runs placement against the parent and every existing child.
    if ([...dirty].some((key) => PLACEMENT_COMPONENTS.has(key))) {
      const candidate: BaseNode = {
        ...node,
        name: built.name,
        components: built.components,
      };
      const parent = graph.getParent(op.id);
      if (parent && !canAcceptChildInGraph(graph, parent, candidate)) {
        return this.reject(
          op,
          'cannot-accept-child',
          `<${parent.type}> "${parent.id}" cannot contain "${op.id}" after this change`,
          op.id,
        );
      }
      const child = graph
        .getChildren(op.id)
        .find((c) => !canAcceptChildInGraph(graph, candidate, c));
      if (child)
        return this.reject(
          op,
          'cannot-accept-child',
          `"${op.id}" cannot contain its child "${child.id}" after this change`,
          op.id,
        );
      if (
        node.parentId === null &&
        this.refusesLibraryRoot(found.pageId, candidate)
      ) {
        return this.reject(
          op,
          'not-allowed',
          'only component sets belong directly under <Components>',
          op.id,
        );
      }
    }
    if (
      this.authority.kind === 'agent' &&
      [...dirty].some((key) => SWAP_COMPONENTS.has(key))
    ) {
      const candidate = { ...node, components: built.components };
      const parent = graph.getParent(op.id);
      const closesCycle = (changed: BaseNode) =>
        (parent !== null && !canAcceptChildInGraph(graph, parent, changed)) ||
        this.carriesCycle(graph, changed);
      // A node that already holds a cycle stays editable.
      if (closesCycle(candidate) && !closesCycle(node))
        return this.reject(
          op,
          'cannot-accept-child',
          `"${op.id}" would show a component inside itself after this change`,
          op.id,
        );
    }
    if (built.name !== node.name) graph.updateNode(op.id, { name: built.name });
    if (dirty.has('valueSources') || dirty.has('instanceOverrides')) {
      if (!this.declaringNodes.has(op.id))
        this.declaringNodes.set(op.id, slotSources(found.pageId, node));
      const ops = this.declaringOps.get(op.id);
      if (ops) ops.push(op);
      else this.declaringOps.set(op.id, [op]);
      const was = slotSources(found.pageId, node);
      const now = slotSources(found.pageId, {
        ...node,
        components: built.components,
      });
      this.declaringSlots.set(
        op,
        new Set(
          [...was.keys(), ...now.keys()].filter(
            (key) => was.get(key) !== now.get(key),
          ),
        ),
      );
    }
    for (const key of dirty) {
      const next = built.components[key];
      if (COLLECTION_KEYS.has(key) && next !== undefined) {
        const collectionKey = key as CollectionKey;
        graph.replaceCollectionItems(
          op.id,
          collectionKey,
          withCarriedItemIds(
            collectionItemsOf(node.components, collectionKey),
            collectionItemsOf(built.components, collectionKey),
          ),
        );
      } else if (key === 'text') {
        const { doc: _doc, ...container } = next as NonNullable<
          NodeComponents['text']
        >;
        graph.updateComponent(op.id, 'text', container);
      } else if (
        key === 'componentProperties' &&
        (next !== undefined || built.components.instance)
      ) {
        this.replacePropertyValues(
          graph,
          node,
          built.components.componentProperties?.values ?? {},
        );
      } else if (next === undefined) {
        graph.removeComponent(op.id, key as OptionalComponentKey);
      } else {
        this.replaceComponent(graph, node, key, next);
      }
    }
    if (contents) this.writeResizedContents(graph, contents);
    if (!built.components.componentVariant) this.noteVariantLeaving(node);
    this.writtenNodes.add(op.id);
    // A Theme or a slot's source (a swap, a property, a default) moves the
    // Theme chain of everything drawn through this node.
    let sets: ReturnType<typeof componentSetLookup> | undefined;
    if (
      dirty.has('themeOverrides') ||
      [...dirty].some((component) =>
        writesComponentSource(
          this.workspace,
          {
            pageId: found.pageId,
            nodeId: op.id,
            component,
            before: node.components,
            after: built.components,
          },
          (sets ??= componentSetLookup(this.workspace, this.setsBefore)),
        ),
      )
    )
      this.tokenScopeRoots.add(op.id);
    this.applied += 1;
  }

  /**
   * Writes a node's rebuilt component whole. `updateComponent` merges, so a
   * field the component held and `next` does not (an unset `layout`, `skew`,
   * `crop`) has to be cleared, or it outlives the attribute that stated it.
   */
  private replaceComponent(
    graph: SceneGraphLike,
    node: BaseNode,
    key: keyof NodeComponents,
    next: object,
  ): void {
    const dropped = Object.keys(node.components[key] ?? {}).filter(
      (field) => !(field in next),
    );
    if (dropped.length === 0) {
      graph.updateComponent(node.id, key, next as never);
    } else if (key === 'transform' || key === 'appearance') {
      // Required components: a field present as `undefined` is cleared.
      const cleared = Object.fromEntries(dropped.map((f) => [f, undefined]));
      graph.updateComponent(node.id, key, { ...cleared, ...next } as never);
    } else if (key === 'children') {
      // Not removable while the node holds children; `null` clears its layout.
      graph.updateComponent(node.id, key, { flexLayout: null, ...next });
    } else {
      graph.removeComponent(node.id, key);
      graph.updateComponent(node.id, key, next as never);
    }
  }

  /**
   * Writes an instance's property values whole. The graph merges them one by
   * one, so a value left out goes one by one too: one a peer sets meanwhile
   * stays.
   */
  private replacePropertyValues(
    graph: SceneGraphLike,
    node: BaseNode,
    values: ComponentPropertiesComponent['values'],
  ): void {
    if (Object.keys(values).length > 0)
      graph.updateComponent(node.id, 'componentProperties', { values });
    for (const id of Object.keys(
      node.components.componentProperties?.values ?? {},
    ))
      if (!Object.hasOwn(values, id))
        graph.removeComponentPropertyValue(node.id, id);
  }

  /**
   * Writes the boxes a container's resize gave what it holds, each as the graph
   * stores it, with a path's or polyline's vertices rescaled into that box.
   */
  private writeResizedContents(
    graph: SceneGraphLike,
    contents: ReadonlyMap<string, Partial<TransformComponent>>,
  ): void {
    for (const [id, patch] of contents) {
      const node = graph.getNode(id);
      if (!node) continue;
      const box = normalizeTransformForWrite(node.type, patch);
      const geometry = resizeNodeGeometry(node, box);
      graph.updateComponent(id, 'transform', box);
      if (geometry?.path) graph.updateComponent(id, 'path', geometry.path);
      if (geometry?.points)
        graph.updateComponent(id, 'points', geometry.points);
    }
  }

  text(op: Extract<CrystalPatchOp, { op: 'text' }>): void {
    const found = this.locate(op.id);
    if (!found)
      return this.reject(
        op,
        'missing-node',
        `node "${op.id}" does not exist`,
        op.id,
      );
    if (found.node.type !== 'text')
      return this.reject(
        op,
        'invalid-attrs',
        `"${op.id}" is not a Text node`,
        op.id,
      );
    found.graph.updateComponent(op.id, 'text', {
      doc: createStandaloneTextFragment(op.doc),
    });
    this.writtenNodes.add(op.id);
    this.applied += 1;
  }

  move(op: Extract<CrystalPatchOp, { op: 'move' }>): void {
    const found = this.locate(op.id);
    if (!found)
      return this.reject(
        op,
        'missing-node',
        `node "${op.id}" does not exist`,
        op.id,
      );
    const target = this.graphOf(op.pageId);
    if (!target)
      return this.reject(
        op,
        'missing-page',
        `page "${op.pageId}" does not exist`,
        op.id,
      );
    const parent = op.parentId === null ? null : target.getNode(op.parentId);
    if (op.parentId !== null && !parent)
      return this.reject(
        op,
        'missing-parent',
        `parent "${op.parentId}" is missing`,
        op.id,
      );
    if (
      parent &&
      (parent.id === op.id ||
        target.getAncestors(parent.id).some((a) => a.id === op.id))
    ) {
      return this.reject(
        op,
        'missing-parent',
        `cannot move "${op.id}" into its own subtree`,
        op.id,
      );
    }
    if (parent && !canAcceptChildInGraph(target, parent, found.node))
      return this.reject(
        op,
        'cannot-accept-child',
        `<${parent.type}> "${parent.id}" cannot contain "${op.id}"`,
        op.id,
      );
    if (op.parentId === null && this.refusesLibraryRoot(op.pageId, found.node))
      return this.reject(
        op,
        'not-allowed',
        'only component sets belong directly under <Components>',
        op.id,
      );
    const index = Math.max(0, op.index);
    if (target === found.graph) {
      try {
        found.graph.moveNode(
          op.id,
          op.parentId,
          Math.min(index, found.graph.getChildIds(op.parentId).length),
        );
      } catch (error) {
        return this.reject(op, 'engine-error', String(error), op.id);
      }
    } else {
      try {
        target.transferSubtreeFrom(found.graph, op.id, op.parentId, index);
      } catch (error) {
        return this.reject(op, 'engine-error', String(error), op.id);
      }
    }
    if (op.parentId === null) this.createdRoots.push(op.id);
    if (op.pageId !== found.pageId || op.parentId !== found.node.parentId) {
      this.noteVariantLeaving(found.node);
      this.tokenScopeRoots.add(op.id);
    }
    this.applied += 1;
  }

  reorder(op: Extract<CrystalPatchOp, { op: 'reorder' }>): void {
    const graph = this.graphOf(op.pageId);
    if (!graph)
      return this.reject(
        op,
        'missing-page',
        `page "${op.pageId}" does not exist`,
      );
    if (op.parentId !== null && !graph.getNode(op.parentId))
      return this.reject(
        op,
        'missing-parent',
        `parent "${op.parentId}" is missing`,
        op.parentId,
      );
    const current = graph.getChildIds(op.parentId);
    // Move only the ids outside the longest run that is already in order, each to just after
    // its target predecessor: the fewest writes any reorder can make (moving one of 1000
    // siblings is one `moveNode`, not 999). `live` mirrors the graph's order as the moves land.
    // `moveNode`'s index counts the siblings WITH the moved node still among them.
    const final = reorderedSiblings(current, op.order);
    const unmoved = unmovedIds(current, final);
    const live = [...current];
    final.forEach((id, index) => {
      if (unmoved.has(id)) return;
      const engineIndex = index === 0 ? 0 : live.indexOf(final[index - 1]!) + 1;
      graph.moveNode(id, op.parentId, engineIndex);
      live.splice(live.indexOf(id), 1);
      live.splice(index === 0 ? 0 : live.indexOf(final[index - 1]!) + 1, 0, id);
    });
    this.applied += 1;
  }

  /** An agent's content would be invisible on a library page; only component sets belong at its root. */
  private refusesLibraryRoot(pageId: string, node: BaseNode): boolean {
    return (
      this.authority.kind === 'agent' &&
      this.pageOf(pageId)?.role === 'library' &&
      !hasComponent(node, 'componentSet')
    );
  }

  page(op: Extract<CrystalPatchOp, { op: 'page' }>): void {
    if (op.action === 'add') {
      if (this.workspace.getPage(op.id))
        return this.reject(
          op,
          'id-collision',
          `page "${op.id}" already exists`,
          op.id,
        );
      if (op.role && this.authority.kind === 'agent')
        return this.reject(
          op,
          'not-allowed',
          'this page cannot be added',
          op.id,
        );
      // A document keeps one library page: an added one's content goes to it.
      const library =
        op.role === 'library'
          ? this.workspace.getPages().find((page) => page.role === 'library')
          : undefined;
      if (library) {
        this.pageAliases.set(op.id, library.id);
        this.applied += 1;
        return;
      }
      const others = this.workspace.getPages().map((page) => page.id);
      this.workspace.addPage(op.name, {
        id: op.id,
        ...(op.role ? { role: op.role } : {}),
      });
      // `addPage` always appends; an earlier index is a reorder of the visible page list.
      const at = Math.max(0, Math.min(op.index, others.length));
      if (at < others.length)
        this.workspace.reorderPages([
          ...others.slice(0, at),
          op.id,
          ...others.slice(at),
        ]);
    } else if (op.action === 'rename') {
      if (!this.workspace.getPage(op.id))
        return this.reject(
          op,
          'missing-page',
          `page "${op.id}" does not exist`,
          op.id,
        );
      this.workspace.renamePage(op.id, op.name);
    } else {
      if (this.authority.kind === 'agent')
        return this.reject(
          op,
          'not-allowed',
          'an agent may not remove a page',
          op.id,
        );
      if (!this.workspace.getPage(op.id))
        return this.reject(
          op,
          'missing-page',
          `page "${op.id}" does not exist`,
          op.id,
        );
      this.workspace.removePage(op.id);
    }
    this.applied += 1;
  }

  /**
   * A temp name guaranteed unique against every set name that currently
   * exists: a real set could already be named `crystal-tmp-<id>` (this
   * happened in review: a swap collided with a pre-existing set that had
   * that exact name and the collision was swallowed). Counts up from the
   * plain form until `getSets()` has no set holding the candidate.
   */
  uniqueTempName(id: string): string {
    const store = this.workspace.tokenStore;
    const taken = new Set([...store.getSets().values()].map((s) => s.name));
    let candidate = `crystal-tmp-${id}`;
    for (let n = 1; taken.has(candidate); n += 1)
      candidate = `crystal-tmp-${id}-${n}`;
    return candidate;
  }

  /**
   * A patch that swaps two Token Set names emits two independent `tokenSet
   * update` ops, each naming the OTHER set's CURRENT name: applying them in
   * patch order would have the first collide with a name the second set
   * still holds (`store.addSet`/`updateSet` reject a name already owned by a
   * different set). Renaming every set that IS about to be renamed to a
   * temporary, per-id-unique name up front frees every target name before
   * any of the real renames run, so the FINAL names still land in patch
   * order once the main loop reaches each op.
   *
   * Records, per op, the set's ORIGINAL name (so a later-rejected FINAL
   * rename can restore it; see `applyTokenSetRename`) and whether the temp
   * rename itself failed. A failed temp rename is NOT swallowed: the set
   * never left its original name, `applyTokenSetRename` reports it as an
   * `engine-error` and skips the final rename outright.
   */
  /**
   * Remembers every node the patch adds or whose box a `set` writes, before any
   * op runs, so a container resized by the same patch leaves such a node as the
   * patch states it, whichever op comes first: an editor gesture likewise leaves
   * a node it transforms on its own out of an ancestor's reflow.
   */
  prepareBoxOwners(patch: CrystalPatch): void {
    for (const op of patch) {
      if (op.op === 'add') this.boxOwners.add(op.node.id);
      else if (
        op.op === 'set' &&
        (Object.keys(op.attrs).some((key) => BOX_ATTRS.has(key)) ||
          op.unset.some((key) => BOX_ATTRS.has(key)))
      )
        this.boxOwners.add(op.id);
    }
  }

  prepareTokenSetRenames(patch: CrystalPatch): void {
    if (this.scopeRoot() !== null) return;
    const store = this.workspace.tokenStore;
    for (const op of patch) {
      if (
        op.op !== 'tokenSet' ||
        op.action !== 'update' ||
        op.name === undefined
      )
        continue;
      const set = store.getSet(op.id);
      if (!set) continue;
      const result = store.updateSet(op.id, {
        name: this.uniqueTempName(op.id),
      });
      this.renamePreps.set(op, {
        originalName: set.name,
        tempRenameFailed: !result.ok,
      });
    }
  }

  /**
   * Applies the FINAL name for a `tokenSet update` op whose rename pre-pass
   * parked the set on a temporary name. If the pre-pass's OWN temp rename
   * failed, the set never left its original name and this rejects outright
   * without touching it again. If the FINAL rename is rejected (duplicate or
   * invalid name), the set is restored to the ORIGINAL name `prepareTokenSetRenames`
   * captured (the document must never keep a `crystal-tmp-…` name) and a
   * SECOND `engine-error` names the set if that restore also fails.
   */
  applyTokenSetRename(
    op: Extract<CrystalPatchOp, { op: 'tokenSet'; action: 'update' }>,
    name: string,
  ): boolean {
    const store = this.workspace.tokenStore;
    const prep = this.renamePreps.get(op);
    if (prep?.tempRenameFailed) {
      this.reject(
        op,
        'engine-error',
        `token set "${op.id}": could not park it on a temporary name before renaming`,
        op.id,
      );
      return false;
    }
    const result = store.updateSet(op.id, { name });
    if (result.ok) return true;
    this.reject(
      op,
      'engine-error',
      `token set "${op.id}": ${JSON.stringify(result)}`,
      op.id,
    );
    if (prep) {
      const restore = store.updateSet(op.id, { name: prep.originalName });
      if (!restore.ok) {
        this.reject(
          op,
          'engine-error',
          `token set "${op.id}": restoring "${prep.originalName}" after a failed rename also failed: ${JSON.stringify(restore)}`,
          op.id,
        );
      }
    }
    return false;
  }

  /**
   * `store.setTokenSetStatus` is the MANUAL-OVERRIDE verb (see its own doc
   * comment on `TokenStore`): asserting one set's override clears every
   * active Token Theme AND rewrites every OTHER set's persisted status to
   * whatever its Theme-derived EFFECTIVE status happened to be at that
   * instant; silently freezing a Theme's override as a manual fallback for
   * sets nobody asked to touch. There is no lower-level API that writes the
   * persisted status alone (`ops/setOps.ts`'s `setTokenSetStatus` is the only
   * writer of `ySetStatuses`), so this captures every set's manual fallback
   * and the active Theme selections before the write, then restores both
   * after. Restoring an unrelated set through the SAME verb is safe once the
   * write below has cleared active Themes: with no Theme left to derive from,
   * that set's "effective" status already equals its own persisted value, so
   * re-asserting it is a same-value write regardless of iteration order.
   * `setActiveTokenTheme` THROWS rather than returning a result when a
   * captured group/theme pairing is no longer valid, so each restore is its
   * own try/catch; a failure there is reported rather than left to escape
   * the atomic. Returns `false` (having rejected `op`) if any restore fails.
   */
  setManualTokenSetStatus(
    op: CrystalPatchOp,
    id: string,
    status: TokenSetStatus,
  ): boolean {
    const store = this.workspace.tokenStore;
    const activeThemes = store.getActiveTokenThemes();
    const manualStatuses = new Map(
      store
        .getSetOrder()
        .map((setId) => [setId, store.getManualTokenSetStatus(setId)] as const),
    );
    store.setTokenSetStatus(id, status);
    for (const [setId, manual] of manualStatuses) {
      if (setId !== id) store.setTokenSetStatus(setId, manual);
    }
    let ok = true;
    for (const [groupId, themeId] of activeThemes) {
      try {
        store.setActiveTokenTheme(groupId, themeId);
      } catch (error) {
        this.reject(
          op,
          'engine-error',
          `restoring active theme "${themeId}" for group "${groupId}" after a status update: ${String(error)}`,
          groupId,
        );
        ok = false;
      }
    }
    return ok;
  }

  tokenSet(op: Extract<CrystalPatchOp, { op: 'tokenSet' }>): void {
    this.tokenContextChanged = true;
    const store = this.workspace.tokenStore;
    if (op.action === 'add') {
      const others = store.getSetOrder().filter((id) => id !== op.set.id);
      const result = store.addSet(
        { id: op.set.id, name: op.set.name, tokens: {} },
        { status: op.set.status },
      );
      if (!result.ok)
        return this.reject(
          op,
          'engine-error',
          `token set "${op.set.id}": ${JSON.stringify(result)}`,
          op.set.id,
        );
      // `addSet` always appends; an earlier index is a reorder of the set list.
      const at = Math.max(0, Math.min(op.index, others.length));
      if (at < others.length) {
        const reordered = store.reorderSets([
          ...others.slice(0, at),
          op.set.id,
          ...others.slice(at),
        ]);
        if (!reordered.ok)
          this.reject(
            op,
            'engine-error',
            `token set "${op.set.id}" placed at the end: ${JSON.stringify(reordered)}`,
            op.set.id,
          );
      }
      for (const token of op.set.tokens)
        this.token({ op: 'token', action: 'set', setId: op.set.id, token });
    } else if (op.action === 'remove') {
      store.removeSet(op.id);
    } else if (op.action === 'update') {
      if (op.name !== undefined && !this.applyTokenSetRename(op, op.name))
        return;
      if (
        op.status !== undefined &&
        !this.setManualTokenSetStatus(op, op.id, op.status)
      )
        return;
    } else {
      const result = store.reorderSets(op.order);
      if (!result.ok)
        return this.reject(
          op,
          'engine-error',
          `token set reorder: ${JSON.stringify(result)}`,
        );
    }
    this.applied += 1;
  }

  token(op: Extract<CrystalPatchOp, { op: 'token' }>): void {
    const store = this.workspace.tokenStore;
    const path = op.action === 'set' ? op.token.path : op.path;
    const located = store.getTokenAtPath(op.setId, path);
    if (located.kind === 'TokenNameConflict')
      return this.reject(
        op,
        'engine-error',
        `token "${path}" is ambiguous in set "${op.setId}"`,
        `${op.setId}/${path}`,
      );
    if (op.action === 'remove') {
      if (located.kind === 'Found') {
        store.removeToken(located.tokenId);
        this.changedTokenPaths.add(path);
      }
      this.applied += 1;
      return;
    }
    const tokenId: TokenId =
      located.kind === 'Found'
        ? located.tokenId
        : store.allocateTokenIdentities(1)[0]!;
    const name = path.slice(path.lastIndexOf('.') + 1);
    const result = store.setToken(op.setId, tokenId, {
      path,
      name,
      type: op.token.type,
      value: op.token.value,
      ...(op.token.description === undefined
        ? {}
        : { description: op.token.description }),
    });
    if (!result.ok)
      return this.reject(
        op,
        'engine-error',
        `token "${path}": ${JSON.stringify(result)}`,
        `${op.setId}/${path}`,
      );
    this.changedTokenPaths.add(path);
    this.applied += 1;
  }

  /**
   * A rejected group or theme write used to `return` immediately, silently
   * abandoning every LATER group in `op.groups`, including their active
   * Theme selections, for the sake of one earlier failure. Every group is
   * now attempted regardless of an earlier one's outcome; a failure is
   * recorded and the loop moves on (`continue`), and the whole op counts as
   * applied only when nothing was rejected. A group whose OWN record failed
   * skips its themes and active-Theme entirely (nothing in it can be
   * trusted without that record) and a group whose active Theme is one of
   * the themes that failed to write skips ONLY the active-Theme selection
   * (`setActiveTokenTheme` throws for a theme id the store doesn't have),
   * leaving whatever was active before untouched rather than crashing.
   */
  themes(op: Extract<CrystalPatchOp, { op: 'themes' }>): void {
    this.tokenContextChanged = true;
    const store = this.workspace.tokenStore;
    const wanted = new Map<string, CrystalThemeGroup>(
      op.groups.map((g) => [g.id, g]),
    );
    for (const [id, group] of store.getTokenThemeGroups()) {
      if (wanted.has(id)) continue;
      for (const themeId of group.themeIds) store.removeTokenTheme(themeId);
      store.removeTokenThemeGroup(id);
    }
    let ok = true;
    for (const group of op.groups) {
      const themeIds = group.themes.map((t) => t.id);
      const groupResult = store.getTokenThemeGroup(group.id)
        ? store.updateTokenThemeGroup(group.id, { name: group.name, themeIds })
        : store.addTokenThemeGroup({
            id: group.id,
            name: group.name,
            themeIds,
          });
      if (!groupResult.ok) {
        this.reject(
          op,
          'engine-error',
          `theme group "${group.id}": ${JSON.stringify(groupResult)}`,
          group.id,
        );
        ok = false;
        continue;
      }
      const failedThemeIds = new Set<string>();
      for (const theme of group.themes) {
        const sets = Object.entries(theme.sets).map(([setId, status]) => ({
          setId,
          status,
        }));
        const themeResult = store.getTokenTheme(theme.id)
          ? store.updateTokenTheme(theme.id, {
              name: theme.name,
              groupId: group.id,
              sets,
            })
          : store.addTokenTheme({
              id: theme.id,
              name: theme.name,
              groupId: group.id,
              sets,
            });
        if (!themeResult.ok) {
          this.reject(
            op,
            'engine-error',
            `theme "${theme.id}": ${JSON.stringify(themeResult)}`,
            theme.id,
          );
          ok = false;
          failedThemeIds.add(theme.id);
        }
      }
      if (group.activeThemeId === null) store.clearActiveTokenTheme(group.id);
      else if (
        !group.themes.some((theme) => theme.id === group.activeThemeId)
      ) {
        // `setActiveTokenTheme` THROWS for a theme outside the group; validate first.
        this.reject(
          op,
          'engine-error',
          `theme group "${group.id}": active theme "${group.activeThemeId}" is not one of its themes`,
          group.id,
        );
        ok = false;
      } else if (!failedThemeIds.has(group.activeThemeId))
        store.setActiveTokenTheme(group.id, group.activeThemeId);
    }
    if (ok) this.applied += 1;
  }
}

/**
 * Writes `patch` in order, as many ops per slice as `more()` allows. A run of
 * ops that {@link Writer.batchGraphOf} places on one page shares one
 * transaction, so a large import publishes once per slice, not once per node.
 */
function patchSliceWriter(writer: Writer, patch: CrystalPatch): SliceWriter {
  let next = 0;
  return (more) => {
    while (next < patch.length) {
      const graph = writer.batchGraphOf(patch[next]!);
      if (!graph) {
        writer.dispatchGuarded(patch[next++]!);
        if (!more()) break;
        continue;
      }
      let go = true;
      graph.batchUpdate(() => {
        do {
          writer.dispatchGuarded(patch[next++]!);
          go = more();
        } while (
          go &&
          next < patch.length &&
          writer.batchGraphOf(patch[next]!) === graph
        );
      });
      if (!go) break;
    }
    return next < patch.length;
  };
}

/**
 * A binding the patch declares is settled against the tokens of the whole patch,
 * so whether its layer takes it (a lock, an instance's restriction, an unsupported
 * target) is known only once every op is written. Such a refusal rolls the attempt
 * back; the ops that wrote the refused bindings are rejected and the rest written
 * again. Each repeat leaves out at least one more op, so there are at most
 * `patch.length + 1` attempts, and a patch nothing refuses is written once.
 */
export async function applyPatch(
  workspace: WritableCrystalWorkspace,
  patch: CrystalPatch,
  options: ApplyOptions,
): Promise<ApplyResult> {
  const refused = new Map<CrystalPatchOp, ApplyRejection>();
  for (;;) {
    const ops =
      refused.size === 0 ? patch : patch.filter((op) => !refused.has(op));
    const attempt = await applyPatchAttempt(workspace, ops, options);
    if (attempt.kind === 'applied') {
      if (refused.size === 0) return attempt.result;
      const order = new Map(patch.map((op, index) => [op, index]));
      const rejected = [...refused.values(), ...attempt.result.rejected].sort(
        (left, right) => order.get(left.op)! - order.get(right.op)!,
      );
      return { ...attempt.result, rejected };
    }
    let excluded = false;
    for (const { address, error } of attempt.error.refusals) {
      const target = address.sceneTarget;
      const nodeId = target.kind === 'node' ? target.nodeId : target.instanceId;
      const ops = attempt.declaringOps.get(nodeId) ?? [];
      const slot = slotKey(address);
      let writer: CrystalPatchOp | undefined;
      for (let index = ops.length - 1; index >= 0; index--) {
        const op = ops[index]!;
        if (attempt.declaringSlots.get(op)?.has(slot)) {
          writer = op;
          break;
        }
      }
      for (const op of writer ? [writer] : ops) {
        if (refused.has(op)) continue;
        refused.set(
          op,
          refusedBindingRejection(op, nodeId, address, error.decision.reason),
        );
        excluded = true;
      }
    }
    if (!excluded) throw attempt.atomicError;
  }
}

/** The rejection of an op whose declared binding its layer refused. */
function refusedBindingRejection(
  op: CrystalPatchOp,
  nodeId: string,
  address: ConsumerAddress,
  reason: DeclaredValueSourcesRejectedError['decision']['reason'],
): ApplyRejection {
  const binding = JSON.stringify(address.bindingTarget);
  const why =
    reason === 'unsupported'
      ? 'the target is unsupported. Check the target and collection referenceId'
      : reason === 'locked'
        ? 'the layer is locked'
        : reason === 'restricted-by-instance'
          ? 'its instance does not let this property be overridden'
          : 'the layer cannot be edited';
  const id = opSubjectId(op);
  return {
    op,
    ...(id === undefined ? {} : { id }),
    reason: reason === 'unsupported' ? 'invalid-attrs' : 'not-allowed',
    message: `Binding ${binding} on ${nodeId}: ${why}; this op was not written.`,
  };
}

type PatchAttempt =
  | { readonly kind: 'applied'; readonly result: ApplyResult }
  | {
      readonly kind: 'refused';
      readonly error: DeclaredValueSourcesRejectedError;
      readonly atomicError: AtomicError;
      readonly declaringOps: ReadonlyMap<string, readonly CrystalPatchOp[]>;
      readonly declaringSlots: ReadonlyMap<CrystalPatchOp, ReadonlySet<string>>;
    };

async function applyPatchAttempt(
  workspace: WritableCrystalWorkspace,
  patch: CrystalPatch,
  options: ApplyOptions,
): Promise<PatchAttempt> {
  const writer = new Writer(workspace, options.authority ?? { kind: 'user' });
  const sourceNodes: { pageId: string; nodeId: string }[] = [];
  const refreshSourceIndex = () => {
    if (sourceNodes.length === 0) return;
    const index = workspace.valueSourceIndex;
    for (const { pageId, nodeId } of sourceNodes)
      index.refreshNode(pageId, nodeId, workspace.getPage(pageId)?.sceneGraph);
  };
  try {
    let before: ValueSourceResolutionSnapshot | null = null;
    const begin = () => {
      before = patch.some(
        (op) =>
          op.op === 'tokenSet' ||
          op.op === 'themes' ||
          op.op === 'baseFontSize',
      )
        ? captureValueSourceResolutions(workspace)
        : null;
      writer.prepareTokenSetRenames(patch);
      writer.prepareBoxOwners(patch);
    };
    const finish = (): ValueSourceInvalidation | null => {
      // A local theme or reparent changes the context inherited by the subtree, not only its owner.
      // Resolve those consumers through the same canonical source pipeline as UI edits.
      const scopeRoots: { pageId: string; nodeId: string }[] = [];
      for (const rootId of writer.tokenScopeRoots) {
        const found = writer.locate(rootId);
        if (!found) continue;
        scopeRoots.push({ pageId: found.pageId, nodeId: rootId });
        writer.writtenNodes.add(rootId);
        for (const node of found.graph.getDescendants(rootId))
          writer.writtenNodes.add(node.id);
      }
      // Compact graph hooks arrive after commit. Resolve against the sources authored
      // in this transaction, never the previous index entries (or an empty new-node index).
      for (const nodeId of writer.writtenNodes) {
        const found = writer.locate(nodeId);
        if (found) sourceNodes.push({ pageId: found.pageId, nodeId });
      }
      refreshSourceIndex();
      // Resolve the union once: an authored slot can also be affected by its Token or Theme.
      // Instances of a moved or re-themed subtree's component set inherit its scope too.
      const consumers = [
        ...sourceNodes.flatMap(({ pageId, nodeId }) =>
          workspace.valueSourceIndex.getConsumersForNode(pageId, nodeId),
        ),
        ...consumersInTokenThemeScope(workspace, scopeRoots),
      ];
      // A binding the patch wrote that its layer cannot take refuses the patch;
      // one it only re-evaluates is diagnosed.
      const declared: ConsumerAddress[] = [];
      for (const [nodeId, previous] of writer.declaringNodes) {
        const found = writer.locate(nodeId);
        if (!found) continue;
        for (const address of workspace.valueSourceIndex.getConsumersForNode(
          found.pageId,
          nodeId,
        )) {
          const source = workspace.valueSourceIndex.getSource(address);
          if (
            previous === null ||
            previous.get(slotKey(address)) !== canonicalString(source)
          )
            declared.push(address);
        }
      }
      if (
        (writer.tokenContextChanged || writer.tokenEnvironmentChanged) &&
        before !== null
      )
        return { kind: 'context', before, consumers, declared };
      if (writer.tokenEnvironmentChanged)
        return { kind: 'environment', declared };
      if (writer.changedTokenPaths.size)
        return {
          kind: 'paths',
          paths: writer.changedTokenPaths,
          consumers,
          declared,
        };
      return consumers.length
        ? { kind: 'consumers', consumers, declared }
        : null;
    };
    const writeSlice = patchSliceWriter(writer, patch);
    const { slices } = options;
    const write = slices
      ? async () => {
          begin();
          await writeInSlices(slices, writeSlice);
          writer.completeStructure();
          // Resolving what the patch wrote takes a turn of its own.
          await slices.yield();
          const invalidation = finish();
          if (invalidation)
            await reconcileValueSourcesInSlices(
              workspace,
              invalidation,
              slices,
            );
        }
      : () => {
          begin();
          writeSlice(() => true);
          writer.completeStructure();
          const invalidation = finish();
          if (invalidation) reconcileValueSources(workspace, invalidation);
        };
    const stage = options.stageImportResources;
    await workspace.atomic(
      options.label,
      stage
        ? async () => {
            await stage();
            return write();
          }
        : write,
    );
  } catch (error) {
    // A refused declared binding is repairable input only after the whole write
    // is known to be rolled back. Storage/rollback failures remain exceptions.
    if (
      !(error instanceof AtomicError) ||
      !error.rolledBack ||
      !(error.cause instanceof DeclaredValueSourcesRejectedError)
    )
      throw error;
    return {
      kind: 'refused',
      error: error.cause,
      atomicError: error,
      declaringOps: writer.declaringOps,
      declaringSlots: writer.declaringSlots,
    };
  } finally {
    // A failed atomic may roll its nodes back. The index must follow that actual
    // state too; this bounded refresh performs no document writes or notifications.
    refreshSourceIndex();
  }
  return {
    kind: 'applied',
    result: {
      applied: writer.applied,
      rejected: writer.rejected,
      createdRootIds: writer.createdRoots,
    },
  };
}

/** A binding slot independent of the page its node sits on. */
function slotKey(address: ConsumerAddress): string {
  return consumerAddressKey({ ...address, pageId: '' });
}

/** A node's binding sources by page-independent slot. */
function slotSources(
  pageId: string,
  node: BaseNode,
): ReadonlyMap<string, string> {
  const sources = new Map<string, string>();
  for (const { address, source } of nodeValueSourceConsumers(
    pageId,
    node,
  ).values())
    sources.set(slotKey(address), canonicalString(source));
  return sources;
}
