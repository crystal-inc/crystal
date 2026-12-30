import {
  rewriteRefsInTokenValue,
  type MaterializedToken,
  type OwnedTokenPreviewStore,
  type TokenId,
  type TokenLocation,
  type TokenPreviewOwner,
  type TokenStore,
} from '@repo/engine/tokens';
import {
  type LocalSceneView,
  type OverlayOwner,
  type OwnedLocalScene,
} from '@repo/engine/scene';
import {
  LiveEditSession,
  createAuthoredDocumentPublisher,
  type LiveEditProjection,
  type PresenceProvider,
} from '@repo/renderer';
import { generateId } from '@repo/shared';
import {
  planValueSourcePreviews,
  propagateValueSources,
  renameTokenWithConsumers,
  type PaintContents,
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

interface TokenDependentDocumentProjectionOptions {
  readonly doc: WorkspaceDoc;
  readonly owner: TokenPreviewOwner;
  readonly localScene?: LocalSceneView;
  readonly pageId?: string;
  readonly presence?: PresenceProvider;
  readonly gestureId: string;
}

class TokenDependentDocumentProjection implements TokenDependentProjection {
  private readonly ownedScene: OwnedLocalScene | undefined;
  private readonly publisher:
    ReturnType<typeof createAuthoredDocumentPublisher> | undefined;
  private projectedNodeIds = new Set<string>();
  /** Every step of the edit plans the same layers. */
  private readonly paintContents: PaintContents = new WeakMap();

  private readonly options: TokenDependentDocumentProjectionOptions;

  constructor(options: TokenDependentDocumentProjectionOptions) {
    this.options = options;
    this.ownedScene = options.localScene?.forOwner(options.owner);
    this.publisher = options.presence
      ? createAuthoredDocumentPublisher(options.presence, options.gestureId)
      : undefined;
  }

  preview(plan: TokenDependentPreviewPlan): void {
    const pages = planValueSourcePreviews(
      this.options.doc,
      plan.affectedPaths,
      {
        ...TOKEN_GEOMETRY_PROPAGATION,
        previewSelection: { kind: 'owner', owner: this.options.owner },
        ...(plan.referenceRemap ? { referenceRemap: plan.referenceRemap } : {}),
      },
      this.paintContents,
    );
    this.ownedScene?.batch(() => {
      const active = this.options.pageId
        ? pages?.get(this.options.pageId)
        : undefined;
      for (const id of this.projectedNodeIds)
        if (!active?.has(id)) this.ownedScene!.releaseOverride(id);
      this.projectedNodeIds = new Set(active?.keys());
      for (const [id, patch] of active ?? [])
        this.ownedScene!.replaceOverride(id, patch);
    });
    if (!pages || pages.size === 0) {
      this.publisher?.clear();
      return;
    }
    this.publisher?.publish(
      new Map(
        [...pages].map(([pageId, overrides]) => [
          pageId,
          {
            overrides,
            ghosts: [],
            hiddenNodeIds: [],
            reparents: [],
            reorders: [],
          },
        ]),
      ),
    );
  }

  commit(
    affectedPaths: readonly string[],
    mutation: WorkspaceMutationContext,
  ): void {
    propagateValueSources(this.options.doc, mutation, new Set(affectedPaths), {
      ...TOKEN_GEOMETRY_PROPAGATION,
      previewSelection: { kind: 'canonical' },
    });
  }

  release(): void {
    this.ownedScene?.clear();
    this.publisher?.clear();
  }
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

function sameLocation(left: TokenLocation, right: TokenLocation): boolean {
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
  private unsubscribeRevision: (() => void) | undefined;
  private unsubscribeInvalidation: (() => void) | undefined;
  private readonly presence: PresenceProvider | undefined;
  private readonly invalidate: () => void;
  private activeIntent: TokenLiveEditIntent | undefined;
  private projecting = false;
  private readonly tokenOwner: TokenPreviewOwner;
  private ownedStateReleased = false;
  private targetInvalidated = false;
  private applyingCommit = false;

  constructor(
    doc: WorkspaceDoc,
    owner: TokenPreviewOwner,
    dependents: TokenDependentProjection,
    presence: PresenceProvider | undefined,
    invalidate: () => void,
  ) {
    this.doc = doc;
    this.tokenOwner = owner;
    this.store = doc.tokenStore;
    this.previewStore = doc.tokenStore.getPreviewStore().forOwner(owner);
    this.dependents = dependents;
    this.presence = presence;
    this.invalidate = invalidate;
  }

  capture(_store: TokenStore): undefined {
    return undefined;
  }

  begin(_owner: OverlayOwner): void {
    this.previewStore.clear();
    this.ownedStateReleased = false;
    this.targetInvalidated = false;
    this.unsubscribeInvalidation =
      this.presence?.subscribeLocalEditInvalidation?.(this.invalidate);
    this.unsubscribeStore = this.store.subscribe(() =>
      this.releaseIfTargetChanged(),
    );
    this.unsubscribeRevision = this.doc.subscribeRevision(() => {
      if (
        this.applyingCommit ||
        this.projecting ||
        this.targetInvalidated ||
        !this.activeIntent
      )
        return;
      this.preview(_owner, this.activeIntent);
    });
  }

  preview(owner: OverlayOwner, intent: TokenLiveEditIntent): void {
    this.projecting = true;
    try {
      this.projectIntent(owner, intent);
    } finally {
      this.projecting = false;
    }
  }

  private projectIntent(
    _owner: OverlayOwner,
    intent: TokenLiveEditIntent,
  ): void {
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
    this.activeIntent = intent;
    const projected = mergeChanges(token, intent.changes);
    const referenceRemap = this.referenceRemap(token, projected, intent);
    this.previewStore.batch(() => {
      this.previewStore.clear();
      for (const [, set] of this.store.getSets()) {
        for (const canonical of set.tokens.values()) {
          const candidate = canonical.id === token.id ? projected : canonical;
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

  applyCommit(plan: TokenCommitPlan, mutation: WorkspaceMutationContext): void {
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
    this.activeIntent = undefined;
    this.releaseOwnedState();
  }

  private releaseOwnedState(): void {
    if (this.ownedStateReleased) return;
    this.ownedStateReleased = true;
    this.unsubscribeInvalidation?.();
    this.unsubscribeInvalidation = undefined;
    this.unsubscribeRevision?.();
    this.unsubscribeRevision = undefined;
    this.activeIntent = undefined;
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
    return this.store.getAffectedTokenPaths(paths, {
      previewSelection: { kind: 'owner', owner: this.tokenOwner },
    });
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
    return value === token.value ? token : Object.freeze({ ...token, value });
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
      if (!rename.ok) throw new Error(`Token rename failed: ${rename.reason}`);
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
  private committing = false;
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
    readonly presence?: PresenceProvider;
    readonly gestureId?: string;
  }) {
    const owner = options.owner ?? Symbol('token-live-edit');
    const gestureId = options.gestureId ?? generateId();
    if (options.localScene && !options.pageId)
      throw new Error('Token node preview requires an explicit page ID');
    const dependents: TokenDependentProjection[] = [
      new TokenDependentDocumentProjection({ ...options, owner, gestureId }),
    ];
    if (options.dependents) dependents.push(options.dependents);
    const dependentProjection = new CompositeTokenDependentProjection(
      dependents,
    );
    const projection = new TokenLiveEditProjection(
      options.doc,
      owner,
      {
        preview: (plan) => dependentProjection.preview(plan),
        commit: (paths, mutation) =>
          dependentProjection.commit(paths, mutation),
        release: () => dependentProjection.release(),
      },
      options.presence,
      () => {
        if (!this.committing) this.session.cancel();
      },
    );
    this.session = new LiveEditSession({
      owner,
      projection,
      readLatest: () => options.doc.tokenStore,
      getCommitIdentity: () => options.doc,
      runAction: async (label, action) => {
        const end = options.presence?.beginAuthoredCommit?.(gestureId);
        try {
          await runWorkspaceAction(options.doc, label, action);
        } finally {
          end?.();
        }
      },
    });
  }

  begin(): void {
    this.session.begin();
  }

  preview(intent: TokenLiveEditIntent): void {
    this.session.preview(intent);
  }

  commit(label: string): Promise<void> {
    this.committing = true;
    try {
      return this.session.commit(label).finally(() => {
        this.committing = false;
      });
    } catch (error) {
      this.committing = false;
      throw error;
    }
  }

  cancel(): void {
    this.session.cancel();
  }
}
