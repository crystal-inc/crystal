import {
  asPureReference,
  parseBindingTargetKey,
  replaceReference,
  resolveAndWriteSource,
  rewriteRefsInTokenValue,
  type MaterializedToken,
  type OwnedTokenPreviewStore,
  type TokenId,
  type TokenLocation,
  type TokenPreviewOwner,
  type TokenStore,
  type ValueSourceWritePort,
} from '@repo/engine/tokens';
import {
  cloneNode,
  cloneTextDocFragment,
  textFragmentToPmJson,
  type BaseNode,
  type NodeComponents,
} from '@repo/engine/nodes';
import {
  type CollectionItem,
  type CollectionKey,
  type LocalSceneComponentPatch,
  type LocalSceneView,
  type OverlayOwner,
  type OwnedLocalScene,
} from '@repo/engine/scene';
import { LiveEditSession, type LiveEditProjection } from '@repo/renderer';
import {
  propagateValueSources,
  renameTokenWithConsumers,
  type WorkspaceDoc,
  type WorkspaceMutationContext,
} from '@repo/workspace';
import { runWorkspaceAction } from '../workspaceActions';
import { TOKEN_GEOMETRY_PROPAGATION } from '../../tokens/tokenGeometryPropagation';

type EditableTokenFields = Pick<
  MaterializedToken,
  'path' | 'name' | 'value' | 'description'
>;

export interface TokenLiveEditIntent {
  readonly tokenId: TokenId;
  readonly expectedLocation: TokenLocation;
  readonly changes: Partial<EditableTokenFields>;
  readonly updateConsumers?: boolean;
}

export interface TokenDependentProjection {
  preview(plan: TokenDependentPreviewPlan): void;
  commit(
    affectedPaths: readonly string[],
    mutation: WorkspaceMutationContext,
  ): void;
  release(): void;
}

export interface TokenDependentPreviewPlan {
  readonly affectedPaths: readonly string[];
  readonly referenceRemap?: {
    readonly oldPath: string;
    readonly newPath: string;
  };
}

class CompositeTokenDependentProjection implements TokenDependentProjection {
  private readonly projections: readonly TokenDependentProjection[];

  constructor(projections: readonly TokenDependentProjection[]) {
    this.projections = projections;
  }

  preview(plan: TokenDependentPreviewPlan): void {
    for (const projection of this.projections) projection.preview(plan);
  }

  commit(
    affectedPaths: readonly string[],
    mutation: WorkspaceMutationContext,
  ): void {
    for (const projection of this.projections)
      projection.commit(affectedPaths, mutation);
  }

  release(): void {
    for (const projection of this.projections) projection.release();
  }
}

class TokenDependentNodeProjection implements TokenDependentProjection {
  private readonly doc: WorkspaceDoc;
  private readonly pageId: string;
  private readonly owner: OverlayOwner;
  private readonly localScene: LocalSceneView;
  private readonly ownedScene: OwnedLocalScene;
  private projectedNodeIds = new Set<string>();

  constructor(options: {
    readonly doc: WorkspaceDoc;
    readonly pageId: string;
    readonly owner: OverlayOwner;
    readonly localScene: LocalSceneView;
  }) {
    this.doc = options.doc;
    this.pageId = options.pageId;
    this.owner = options.owner;
    this.localScene = options.localScene;
    this.ownedScene = options.localScene.forOwner(options.owner);
  }

  preview(plan: TokenDependentPreviewPlan): void {
    const nodeIds = new Set<string>();
    for (const path of plan.affectedPaths) {
      for (const address of this.doc.valueSourceIndex.getConsumersForToken(
        path,
      )) {
        if (address.pageId !== this.pageId) continue;
        nodeIds.add(
          address.sceneTarget.kind === 'node'
            ? address.sceneTarget.nodeId
            : address.sceneTarget.instanceId,
        );
      }
    }

    this.ownedScene.batch(() => {
      for (const nodeId of this.projectedNodeIds) {
        if (!nodeIds.has(nodeId)) this.ownedScene.releaseOverride(nodeId);
      }
      for (const nodeId of nodeIds) {
        const base = this.localScene.getEffectiveNodeExcluding(
          nodeId,
          this.owner,
        );
        if (!base?.components.valueSources) {
          this.ownedScene.releaseOverride(nodeId);
          continue;
        }
        const patch = this.projectNode(base, plan.referenceRemap);
        this.ownedScene.releaseOverride(nodeId);
        if (Object.keys(patch).length > 0)
          this.ownedScene.overrideNode(nodeId, patch);
      }
    });
    this.projectedNodeIds = nodeIds;
  }

  commit(): void {}

  release(): void {
    for (const nodeId of this.projectedNodeIds)
      this.ownedScene.releaseOverride(nodeId);
    this.projectedNodeIds.clear();
  }

  private projectNode(
    base: NonNullable<ReturnType<LocalSceneView['getEffectiveNode']>>,
    referenceRemap: TokenDependentPreviewPlan['referenceRemap'],
  ): LocalSceneComponentPatch {
    const graph = new ProjectedNodeWritePort(base);
    const overrides = this.collectModeOverrides(base.id);
    const snapshot = this.doc.tokenStore.getResolutionSnapshot(
      overrides ? { themeOverrides: overrides } : undefined,
    );
    const sources = Object.fromEntries(
      Object.entries(base.components.valueSources!.sources).map(
        ([key, entry]) => {
          if (!referenceRemap) return [key, entry];
          const source = replaceReference(
            entry.source,
            referenceRemap.oldPath,
            referenceRemap.newPath,
          );
          return [key, source === entry.source ? entry : { ...entry, source }];
        },
      ),
    );
    graph.updateComponent(base.id, 'valueSources', { sources });
    for (const [key, entry] of Object.entries(sources)) {
      const pureReference = asPureReference(entry.source);
      if (pureReference !== null && !snapshot.enabledPaths.has(pureReference))
        continue;
      try {
        resolveAndWriteSource(
          graph,
          base.id,
          parseBindingTargetKey(key),
          entry.source,
          snapshot.flatContext,
          this.doc.tokenStore.getBaseFontSize(),
          entry.modifier,
          entry.subField,
        );
      } catch {
        // One invalid binding must not suppress valid sibling projections.
      }
    }
    return componentDiff(base.components, graph.getNode(base.id)!.components);
  }

  private collectModeOverrides(nodeId: string): Record<string, string> | null {
    let merged: Record<string, string> | null = null;
    let currentId: string | null = nodeId;
    while (currentId) {
      const node = this.localScene.getEffectiveNodeExcluding(
        currentId,
        this.owner,
      );
      if (!node) break;
      const overrides = node.components.themeOverrides?.overrides;
      if (overrides) {
        merged ??= {};
        for (const [themeGroupId, themeId] of Object.entries(overrides)) {
          if (!(themeGroupId in merged)) merged[themeGroupId] = themeId;
        }
      }
      currentId = node.parentId;
    }
    return merged;
  }
}

class ProjectedNodeWritePort implements ValueSourceWritePort {
  private node: BaseNode;

  constructor(node: BaseNode) {
    this.node = cloneNode(node, 'variant');
  }

  getNode(id: string): BaseNode | undefined {
    return id === this.node.id ? this.node : undefined;
  }

  updateComponent<K extends keyof NodeComponents>(
    id: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ): void {
    if (id !== this.node.id) return;
    const current = this.node.components[key];
    this.node = {
      ...this.node,
      components: {
        ...this.node.components,
        [key]: { ...(current ?? {}), ...partial },
      },
    };
  }

  findCollectionItemIndex<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemKey: string,
  ): number {
    if (nodeId !== this.node.id) return -1;
    return this.collectionItems(collection).findIndex(
      (item) => item.referenceId === itemKey,
    );
  }

  getCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
  ): CollectionItem<K> | undefined {
    if (nodeId !== this.node.id) return undefined;
    // Reads the current projected node — `updateCollectionItem` rewrites it
    // synchronously — so a same-pass second edge write composes on the first.
    return this.collectionItems(collection)[index];
  }

  updateCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
    partial: Partial<CollectionItem<K>>,
  ): void {
    if (nodeId !== this.node.id) return;
    const items = [...this.collectionItems(collection)];
    const current = items[index];
    if (!current) return;
    items[index] = { ...current, ...partial } as CollectionItem<K>;
    this.node = {
      ...this.node,
      components: {
        ...this.node.components,
        [collection]: { [collection]: items },
      },
    };
  }

  private collectionItems<K extends CollectionKey>(
    collection: K,
  ): CollectionItem<K>[] {
    const component = this.node.components[collection] as
      | Record<K, CollectionItem<K>[]>
      | undefined;
    return component?.[collection] ?? [];
  }
}

class CanonicalTokenDependentProjection implements TokenDependentProjection {
  private readonly doc: WorkspaceDoc;
  private readonly owner: TokenPreviewOwner;

  constructor(doc: WorkspaceDoc, owner: TokenPreviewOwner) {
    this.doc = doc;
    this.owner = owner;
  }

  preview(): void {}

  commit(
    affectedPaths: readonly string[],
    mutation: WorkspaceMutationContext,
  ): void {
    propagateValueSources(this.doc, mutation, new Set(affectedPaths), {
      ...TOKEN_GEOMETRY_PROPAGATION,
      excludePreviewOwner: this.owner,
    });
  }

  release(): void {}
}

function componentDiff(
  before: NodeComponents,
  after: NodeComponents,
): LocalSceneComponentPatch {
  const patch: LocalSceneComponentPatch = {};
  for (const key of Object.keys(after) as (keyof NodeComponents)[]) {
    const next = after[key];
    if (next === undefined) continue;
    const previous = before[key];
    if (key === 'text' && previous && next) {
      const previousText = previous as NonNullable<NodeComponents['text']>;
      const nextText = next as NonNullable<NodeComponents['text']>;
      if (
        JSON.stringify(textFragmentToPmJson(previousText.doc)) ===
        JSON.stringify(textFragmentToPmJson(nextText.doc))
      ) {
        continue;
      }
      patch.text = { ...nextText, doc: cloneTextDocFragment(nextText.doc) };
      continue;
    }
    if (JSON.stringify(previous) === JSON.stringify(next)) continue;
    Object.assign(patch, { [key]: next });
  }
  return patch;
}

interface TokenCommitPlan {
  readonly intent: TokenLiveEditIntent;
  readonly affectedPaths: readonly string[];
}

export class TokenLiveEditTargetChangedError extends Error {
  constructor(tokenId: TokenId) {
    super(`Token live-edit target changed before commit: ${tokenId}`);
    this.name = 'TokenLiveEditTargetChangedError';
  }
}

function sameLocation(
  left: TokenLocation,
  right: TokenLocation,
): boolean {
  return left.setId === right.setId && left.path === right.path;
}

function mergeChanges(
  token: MaterializedToken,
  changes: Partial<EditableTokenFields>,
): MaterializedToken {
  return Object.freeze({
    ...token,
    ...structuredClone(changes),
    id: token.id,
    setId: token.setId,
  });
}

function requireTarget(
  store: TokenStore,
  tokenId: TokenId,
  expectedLocation: TokenLocation,
): MaterializedToken {
  const located = store.getTokenLocation(tokenId);
  if (
    located.kind !== 'Found' ||
    !sameLocation(located.location, expectedLocation)
  ) {
    throw new TokenLiveEditTargetChangedError(tokenId);
  }
  const token = store.getToken(tokenId);
  if (!token) throw new TokenLiveEditTargetChangedError(tokenId);
  return token;
}

class TokenLiveEditProjection implements LiveEditProjection<
  TokenLiveEditIntent,
  undefined,
  TokenStore,
  TokenCommitPlan,
  WorkspaceMutationContext
> {
  private readonly store: TokenStore;
  private readonly doc: WorkspaceDoc;
  private readonly previewStore: OwnedTokenPreviewStore;
  private readonly dependents: TokenDependentProjection;
  private activeTarget:
    | {
        readonly tokenId: TokenId;
        readonly expectedLocation: TokenLocation;
      }
    | undefined;
  private unsubscribeStore: (() => void) | undefined;
  private ownedStateReleased = false;
  private targetInvalidated = false;
  private applyingCommit = false;

  constructor(
    doc: WorkspaceDoc,
    owner: TokenPreviewOwner,
    dependents: TokenDependentProjection,
  ) {
    this.doc = doc;
    this.store = doc.tokenStore;
    this.previewStore = doc.tokenStore.getPreviewStore().forOwner(owner);
    this.dependents = dependents;
  }

  capture(_store: TokenStore): undefined {
    return undefined;
  }

  begin(_owner: OverlayOwner): void {
    this.previewStore.clear();
    this.ownedStateReleased = false;
    this.targetInvalidated = false;
    this.unsubscribeStore = this.store.subscribe(() =>
      this.releaseIfTargetChanged(),
    );
  }

  preview(_owner: OverlayOwner, intent: TokenLiveEditIntent): void {
    if (this.targetInvalidated)
      throw new TokenLiveEditTargetChangedError(intent.tokenId);
    const token = requireTarget(
      this.store,
      intent.tokenId,
      intent.expectedLocation,
    );
    this.activeTarget = {
      tokenId: intent.tokenId,
      expectedLocation: intent.expectedLocation,
    };
    const projected = mergeChanges(token, intent.changes);
    const referenceRemap = this.referenceRemap(token, projected, intent);
    this.previewStore.batch(() => {
      this.previewStore.clear();
      for (const [, set] of this.store.getSets()) {
        for (const canonical of set.tokens.values()) {
          const candidate =
            canonical.id === token.id ? projected : canonical;
          const effective = referenceRemap
            ? this.rewriteTokenReferences(candidate, referenceRemap)
            : candidate;
          if (effective !== canonical) this.previewStore.set(effective);
        }
      }
    });
    this.dependents.preview({
      affectedPaths: this.affectedPaths(token.path, projected.path),
      ...(referenceRemap ? { referenceRemap } : {}),
    });
  }

  prepareCommit(
    intent: TokenLiveEditIntent,
    _snapshot: undefined,
    latest: TokenStore,
  ): TokenCommitPlan {
    const token = requireTarget(
      latest,
      intent.tokenId,
      intent.expectedLocation,
    );
    const merged = mergeChanges(token, intent.changes);
    const referenceRemap = this.referenceRemap(token, merged, intent);
    const next = referenceRemap
      ? this.rewriteTokenReferences(merged, referenceRemap)
      : merged;
    this.assertWritable(latest, token, next);
    return Object.freeze({
      intent: Object.freeze(structuredClone(intent)),
      affectedPaths: this.affectedPaths(token.path, next.path),
    });
  }

  applyCommit(
    plan: TokenCommitPlan,
    mutation: WorkspaceMutationContext,
  ): void {
    this.applyingCommit = true;
    try {
      this.applyCommitWithinScope(plan, mutation);
    } finally {
      this.applyingCommit = false;
    }
  }

  private applyCommitWithinScope(
    plan: TokenCommitPlan,
    mutation: WorkspaceMutationContext,
  ): void {
    const store = mutation.tokens();
    const current = requireTarget(
      store,
      plan.intent.tokenId,
      plan.intent.expectedLocation,
    );
    const merged = mergeChanges(current, plan.intent.changes);
    const referenceRemap = this.referenceRemap(current, merged, plan.intent);
    const next = referenceRemap
      ? this.rewriteTokenReferences(merged, referenceRemap)
      : merged;
    this.assertWritable(store, current, next);
    if (next.path !== current.path) {
      this.activeTarget = {
        tokenId: current.id,
        expectedLocation: { setId: current.setId, path: next.path },
      };
    }

    if (next.path !== current.path) {
      const rename = renameTokenWithConsumers(
        this.doc,
        mutation,
        current.id,
        current.path,
        next.path,
        { updateConsumers: plan.intent.updateConsumers ?? true },
      );
      if (rename.conflict)
        throw new Error(`Token rename failed: ${rename.failure.reason}`);
    }
    const write = store.setToken(current.setId, current.id, next);
    if (!write.ok) throw new Error(`Token write failed: ${write.reason}`);
    this.dependents.commit(plan.affectedPaths, mutation);
  }

  release(): void {
    this.unsubscribeStore?.();
    this.unsubscribeStore = undefined;
    this.activeTarget = undefined;
    this.releaseOwnedState();
  }

  private releaseOwnedState(): void {
    if (this.ownedStateReleased) return;
    this.ownedStateReleased = true;
    this.previewStore.clear();
    this.dependents.release();
  }

  private releaseIfTargetChanged(): void {
    const target = this.activeTarget;
    if (!target || this.targetInvalidated || this.applyingCommit) return;
    const located = this.store.getTokenLocation(target.tokenId);
    if (
      located.kind === 'Found' &&
      sameLocation(located.location, target.expectedLocation) &&
      this.store.getToken(target.tokenId)
    ) {
      return;
    }
    this.targetInvalidated = true;
    this.unsubscribeStore?.();
    this.unsubscribeStore = undefined;
    this.releaseOwnedState();
  }

  private affectedPaths(...paths: readonly string[]): readonly string[] {
    return this.store.getAffectedTokenPaths(paths);
  }

  private referenceRemap(
    current: MaterializedToken,
    next: MaterializedToken,
    intent: TokenLiveEditIntent,
  ): TokenDependentPreviewPlan['referenceRemap'] {
    if (current.path === next.path || intent.updateConsumers === false)
      return undefined;
    return Object.freeze({ oldPath: current.path, newPath: next.path });
  }

  private rewriteTokenReferences(
    token: MaterializedToken,
    remap: NonNullable<TokenDependentPreviewPlan['referenceRemap']>,
  ): MaterializedToken {
    const value = rewriteRefsInTokenValue(
      token.value,
      remap.oldPath,
      remap.newPath,
    );
    return value === token.value
      ? token
      : Object.freeze({ ...token, value });
  }

  private assertWritable(
    store: TokenStore,
    current: MaterializedToken,
    next: MaterializedToken,
  ): void {
    if (next.path !== current.path) {
      const rename = store.preflightTokenRename(
        current.id,
        current.path,
        next.path,
      );
      if (!rename.ok)
        throw new Error(`Token rename failed: ${rename.reason}`);
    }
    const write = store.preflightTokenWrite(current.setId, current.id, next);
    if (
      !write.ok &&
      !(next.path !== current.path && write.reason === 'StaleSource')
    ) {
      throw new Error(`Token write failed: ${write.reason}`);
    }
  }
}

/** Token-domain specialization of the shared one-shot live-edit lifecycle. */
export class TokenLiveEditSession {
  private readonly session: LiveEditSession<
    TokenLiveEditIntent,
    undefined,
    TokenStore,
    TokenCommitPlan,
    WorkspaceMutationContext
  >;

  constructor(options: {
    readonly doc: WorkspaceDoc;
    readonly dependents?: TokenDependentProjection;
    readonly localScene?: LocalSceneView;
    readonly pageId?: string;
    readonly owner?: TokenPreviewOwner;
  }) {
    const owner = options.owner ?? Symbol('token-live-edit');
    const dependents: TokenDependentProjection[] = [
      new CanonicalTokenDependentProjection(options.doc, owner),
    ];
    if (options.localScene) {
      if (!options.pageId)
        throw new Error('Token node preview requires an explicit page ID');
      dependents.push(
        new TokenDependentNodeProjection({
          doc: options.doc,
          pageId: options.pageId,
          owner,
          localScene: options.localScene,
        }),
      );
    }
    if (options.dependents) dependents.push(options.dependents);
    const dependentProjection = new CompositeTokenDependentProjection(
      dependents,
    );
    const projection = new TokenLiveEditProjection(
      options.doc,
      owner,
      dependentProjection,
    );
    this.session = new LiveEditSession({
      owner,
      projection,
      readLatest: () => options.doc.tokenStore,
      getCommitIdentity: () => options.doc,
      runAction: (label, action) =>
        runWorkspaceAction(options.doc, label, action),
    });
  }

  begin(): void {
    this.session.begin();
  }

  preview(intent: TokenLiveEditIntent): void {
    this.session.preview(intent);
  }

  commit(label: string): Promise<void> {
    return this.session.commit(label);
  }

  cancel(): void {
    this.session.cancel();
  }
}
