import {
  captureTextRelativeRange,
  cloneTextDocFragment,
  editDetachedTextBody,
  resolveTextRelativeRange,
  type BaseNode,
  type TextAbsoluteRange,
  type TextRelativeRange,
} from '@repo/engine/nodes';
import type * as Y from 'yjs';
import type {
  LocalSceneView,
  LocalSceneComponentPatch,
  OverlayOwner,
  OwnedLocalScene,
  SceneGraphLike,
} from '@repo/engine/scene';
import { bindingTargetKey, type BindingTarget } from '@repo/engine/tokens';
import {
  LiveEditSession,
  createAuthoredLocalScenePublisher,
  SceneGeometryProjection,
  projectEditGeometry,
  assertEditGeometryAdmissible,
  observeEditGeometryChanges,
  type LiveEditProjection,
  type PresenceProvider,
} from '@repo/renderer';
import { generateId } from '@repo/shared';
import type {
  SceneGraph,
  WorkspaceDoc,
  WorkspaceMutationContext,
} from '@repo/workspace';
import type { SelectionSnapshot } from '../selectionSnapshot';
import { runWorkspaceAction, submitWorkspaceAction } from '../workspaceActions';
import { captureEditedTextCreationProperties } from '../../text-creation-properties/captureCurrentTextCreationProperties';

export type TextStyleScope =
  | { readonly kind: 'whole' }
  | {
      readonly kind: 'range';
      readonly nodeId: string;
      readonly range: TextAbsoluteRange;
    };

export interface TextStyleLiveEditIntent {
  readonly nodeIds: readonly string[];
  readonly scope: TextStyleScope;
  readonly markName: string;
  readonly value: unknown;
  readonly tokenRef?: string | null;
  readonly detachValueSource?: {
    readonly nodeId: string;
    readonly target: BindingTarget;
  };
}

interface TextStyleCommitPlan {
  readonly intent: TextStyleLiveEditIntent;
  readonly relativeRange?: TextRelativeRange;
}

export class TextStyleLiveEditTargetChangedError extends Error {
  constructor(nodeId: string) {
    super(`Text style live-edit target changed before commit: ${nodeId}`);
    this.name = 'TextStyleLiveEditTargetChangedError';
  }
}

class TextStyleLiveEditProjection implements LiveEditProjection<
  TextStyleLiveEditIntent,
  undefined,
  SceneGraph,
  TextStyleCommitPlan,
  WorkspaceMutationContext
> {
  private readonly pageId: string;
  private readonly geometry: SceneGeometryProjection;
  private readonly sceneContext: import('../workspaceSceneContext').WorkspaceSceneContext;
  private readonly graph: SceneGraph;
  private readonly owner: OverlayOwner;
  private readonly localScene: LocalSceneView;
  private readonly ownedScene: OwnedLocalScene;
  private readonly geometryScene: OwnedLocalScene;
  private sourceNodeIds = new Set<string>();
  private readonly publisher:
    | ReturnType<typeof createAuthoredLocalScenePublisher>
    | undefined;
  private relativeRange: TextRelativeRange | undefined;
  private activeIntent: TextStyleLiveEditIntent | undefined;
  private unsubscribeGraph: (() => void) | undefined;
  private unsubscribeInvalidation: (() => void) | undefined;
  private readonly presence: PresenceProvider | undefined;
  private readonly invalidate: () => void;
  private applyingCommit = false;
  private invalidated = false;
  private projectedNodeIds = new Set<string>();

  constructor(options: {
    readonly doc: WorkspaceDoc;
    readonly pageId: string;
    readonly owner: OverlayOwner;
    readonly localScene: LocalSceneView;
    readonly geometry?: SceneGeometryProjection;
    readonly presence?: PresenceProvider;
    readonly gestureId?: string;
    readonly invalidate: () => void;
  }) {
    const page = options.doc.getPage(options.pageId);
    if (!page) throw new Error(`Workspace page not found: ${options.pageId}`);
    this.pageId = options.pageId;
    this.geometry =
      options.geometry ??
      new SceneGeometryProjection({ textLayoutMetrics: null });
    this.sceneContext = { doc: options.doc, page, graph: page.sceneGraph };
    this.graph = page.sceneGraph;
    this.owner = options.owner;
    this.localScene = options.localScene;
    this.presence = options.presence;
    this.invalidate = options.invalidate;
    this.publisher = options.presence
      ? createAuthoredLocalScenePublisher(
          options.presence,
          options.gestureId ?? generateId(),
        )
      : undefined;
    const scene = options.localScene.forOwner(options.owner);
    this.ownedScene = this.publisher?.wrap(scene) ?? scene;
    this.geometryScene = options.localScene.forOwner(
      Symbol('text-style-geometry'),
    );
  }

  capture(): undefined {
    return undefined;
  }

  begin(): void {
    this.relativeRange = undefined;
    this.activeIntent = undefined;
    this.invalidated = false;
    this.projectedNodeIds.clear();
    this.unsubscribeInvalidation =
      this.presence?.subscribeLocalEditInvalidation?.(this.invalidate);
    this.unsubscribeGraph = observeEditGeometryChanges(
      {
        pageId: this.pageId,
        graph: this.graph,
        components: this.sceneContext.doc.componentIndex,
      },
      () => this.projectedNodeIds,
      () => {
        if (this.applyingCommit || this.invalidated || !this.activeIntent)
          return;
        this.reprojectLatest();
      },
    );
  }

  preview(_owner: OverlayOwner, intent: TextStyleLiveEditIntent): void {
    if (this.invalidated)
      throw new TextStyleLiveEditTargetChangedError(
        this.targetNodeIds(intent)[0] ?? 'unknown',
      );
    this.captureRange(intent);
    this.activeIntent = freezeIntent(intent);
    this.project(this.activeIntent);
  }

  prepareCommit(
    intent: TextStyleLiveEditIntent,
    _snapshot: undefined,
    latest: SceneGraph,
  ): TextStyleCommitPlan {
    this.requireTargets(latest, intent);
    if (intent.scope.kind === 'range') {
      const fragment = latest.textBodyFragment(intent.scope.nodeId);
      if (
        !fragment ||
        !this.relativeRange ||
        !resolveTextRelativeRange(fragment, this.relativeRange)
      ) {
        throw new TextStyleLiveEditTargetChangedError(intent.scope.nodeId);
      }
    }
    return Object.freeze({
      intent: freezeIntent(intent),
      ...(this.relativeRange ? { relativeRange: this.relativeRange } : {}),
    });
  }

  applyCommit(
    plan: TextStyleCommitPlan,
    mutation: WorkspaceMutationContext,
  ): void {
    this.applyingCommit = true;
    try {
      // Text editors are bound to the canonical body. Edit it in place, and
      // route the batch through the mutation capability so every nested Yjs
      // write uses the workspace's tracked origin and therefore forms one
      // undoable action.
      const scene = mutation.scene(this.pageId);
      scene.batchUpdate(() => {
        this.requireTargets(scene, plan.intent);
        for (const nodeId of this.targetNodeIds(plan.intent)) {
          scene.editTextBody(nodeId, (body) => {
            const range = this.resolveRange(body.fragment, plan);
            body.applyMark(
              plan.intent.markName,
              structuredClone(plan.intent.value),
              {
                tokenRef: plan.intent.tokenRef ?? null,
                ...(range ? { range } : {}),
              },
            );
          });
          const valueSources = this.detachPatch(
            scene.getNode(nodeId)!,
            nodeId,
            plan.intent,
          ).valueSources;
          if (valueSources)
            scene.updateComponent(nodeId, 'valueSources', valueSources);
        }
      });
    } finally {
      this.applyingCommit = false;
    }
  }

  afterCommit(plan: TextStyleCommitPlan): void {
    captureEditedTextCreationProperties(
      this.targetNodeIds(plan.intent),
      plan.intent.scope.kind === 'range' ? 'active-editor' : 'canvas',
      this.sceneContext,
    );
  }

  release(): void {
    this.unsubscribeInvalidation?.();
    this.unsubscribeInvalidation = undefined;
    this.unsubscribeGraph?.();
    this.unsubscribeGraph = undefined;
    this.activeIntent = undefined;
    this.relativeRange = undefined;
    this.projectedNodeIds.clear();
    this.sourceNodeIds.clear();
    this.ownedScene.clear();
    this.geometryScene.clear();
    this.publisher?.clear();
  }

  private captureRange(intent: TextStyleLiveEditIntent): void {
    if (intent.scope.kind !== 'range' || this.relativeRange) return;
    const fragment = this.graph.textBodyFragment(intent.scope.nodeId);
    if (!fragment)
      throw new TextStyleLiveEditTargetChangedError(intent.scope.nodeId);
    this.relativeRange = captureTextRelativeRange(fragment, intent.scope.range);
  }

  private reprojectLatest(): void {
    const intent = this.activeIntent;
    if (!intent) return;
    try {
      this.project(intent);
    } catch (error) {
      if (!(error instanceof TextStyleLiveEditTargetChangedError)) throw error;
      this.invalidated = true;
      this.projectedNodeIds.clear();
      this.sourceNodeIds.clear();
      this.ownedScene.clear();
      this.geometryScene.clear();
      this.publisher?.clear();
    }
  }

  private project(intent: TextStyleLiveEditIntent): void {
    this.requireTargets(this.graph, intent);
    const targetIds = new Set(this.targetNodeIds(intent));
    const patches = new Map<string, LocalSceneComponentPatch>();
    for (const nodeId of targetIds) {
      const base = this.localScene.getEffectiveNodeExcluding(
        nodeId,
        this.owner,
      );
      const canonical = this.graph.textBodyFragment(nodeId);
      if (!base?.components.text || !canonical)
        throw new TextStyleLiveEditTargetChangedError(nodeId);
      const fragment = cloneTextDocFragment(base.components.text.doc);
      const range = this.resolvePreviewRange(canonical, intent);
      editDetachedTextBody(fragment, (body) =>
        body.applyMark(intent.markName, structuredClone(intent.value), {
          tokenRef: intent.tokenRef ?? null,
          ...(range ? { range } : {}),
        }),
      );
      patches.set(nodeId, {
        text: { doc: fragment },
        ...this.detachPatch(base, nodeId, intent),
      });
    }
    // Intrinsic text size and enclosing layout belong to this view's preview,
    // not the canonical text transaction or its undo history.
    const geometry = projectEditGeometry(
      this.geometry,
      {
        pageId: this.pageId,
        graph: this.graph,
        components: this.sceneContext.doc.componentIndex,
      },
      patches,
      [...targetIds],
    );
    assertEditGeometryAdmissible(geometry);
    this.ownedScene.batch(() => {
      for (const nodeId of this.sourceNodeIds)
        this.ownedScene.releaseOverride(nodeId);
      this.geometryScene.batch(() => {
        for (const nodeId of this.projectedNodeIds)
          this.geometryScene.releaseOverride(nodeId);
        for (const [nodeId, patch] of patches)
          this.ownedScene.overrideNode(nodeId, patch);
        // Measured transforms stay private to this view. Only the text edit
        // above belongs in the authored collaboration publication.
        for (const [nodeId, patch] of geometry.patches)
          this.geometryScene.overrideNode(nodeId, patch);
      });
    });
    this.sourceNodeIds = targetIds;
    this.projectedNodeIds = new Set([...targetIds, ...geometry.patches.keys()]);
  }

  private detachPatch(
    node: BaseNode,
    nodeId: string,
    intent: TextStyleLiveEditIntent,
  ): LocalSceneComponentPatch {
    const detach = intent.detachValueSource;
    if (!detach || detach.nodeId !== nodeId) return {};
    const key = bindingTargetKey(detach.target);
    const sources = node.components.valueSources?.sources;
    if (!sources?.[key]) return {};
    const next = structuredClone(sources);
    delete next[key];
    return { valueSources: { sources: next } };
  }

  private requireTargets(
    graph: SceneGraphLike,
    intent: TextStyleLiveEditIntent,
  ): void {
    for (const nodeId of this.targetNodeIds(intent)) {
      if (!graph.getNode(nodeId)?.components.text)
        throw new TextStyleLiveEditTargetChangedError(nodeId);
    }
  }

  private targetNodeIds(intent: TextStyleLiveEditIntent): readonly string[] {
    return intent.scope.kind === 'range'
      ? [intent.scope.nodeId]
      : intent.nodeIds;
  }

  private resolvePreviewRange(
    fragment: Y.XmlFragment,
    intent: TextStyleLiveEditIntent,
  ): TextAbsoluteRange | undefined {
    if (intent.scope.kind !== 'range') return undefined;
    const range =
      this.relativeRange &&
      resolveTextRelativeRange(fragment, this.relativeRange);
    if (!range)
      throw new TextStyleLiveEditTargetChangedError(intent.scope.nodeId);
    return range;
  }

  private resolveRange(
    fragment: Parameters<typeof resolveTextRelativeRange>[0],
    plan: TextStyleCommitPlan,
  ): TextAbsoluteRange | undefined {
    if (plan.intent.scope.kind !== 'range') return undefined;
    const range =
      plan.relativeRange &&
      resolveTextRelativeRange(fragment, plan.relativeRange);
    if (!range)
      throw new TextStyleLiveEditTargetChangedError(plan.intent.scope.nodeId);
    return range;
  }
}

function freezeIntent(
  intent: TextStyleLiveEditIntent,
): TextStyleLiveEditIntent {
  return Object.freeze({
    ...intent,
    nodeIds: Object.freeze([...intent.nodeIds]),
    scope: Object.freeze(structuredClone(intent.scope)),
    value: structuredClone(intent.value),
    ...(intent.detachValueSource
      ? {
          detachValueSource: Object.freeze(
            structuredClone(intent.detachValueSource),
          ),
        }
      : {}),
  });
}

/** Text-mark specialization of the shared one-shot live-edit lifecycle. */
export class TextStyleLiveEditSession {
  private committing = false;
  private readonly session: LiveEditSession<
    TextStyleLiveEditIntent,
    undefined,
    SceneGraph,
    TextStyleCommitPlan,
    WorkspaceMutationContext
  >;

  constructor(options: {
    readonly doc: WorkspaceDoc;
    readonly pageId: string;
    readonly localScene: LocalSceneView;
    readonly geometry?: SceneGeometryProjection;
    readonly owner?: OverlayOwner;
    readonly presence?: PresenceProvider;
    readonly gestureId?: string;
    readonly captureSelection?: () => SelectionSnapshot;
    readonly topLevel?: boolean;
  }) {
    const owner = options.owner ?? Symbol('text-style-live-edit');
    const gestureId = options.gestureId ?? generateId();
    const page = options.doc.getPage(options.pageId);
    if (!page) throw new Error(`Workspace page not found: ${options.pageId}`);
    const projection = new TextStyleLiveEditProjection({
      ...options,
      owner,
      gestureId,
      invalidate: () => {
        if (!this.committing) this.session.cancel();
      },
    });
    this.session = new LiveEditSession({
      owner,
      projection,
      readLatest: () => page.sceneGraph,
      getCommitIdentity: () => options.doc.getPage(options.pageId)?.sceneGraph,
      runAction: async (label, action) => {
        const end = options.presence?.beginAuthoredCommit?.(gestureId);
        try {
          await (options.topLevel ? submitWorkspaceAction : runWorkspaceAction)(
            options.doc,
            label,
            action,
            options.captureSelection,
          );
        } finally {
          end?.();
        }
      },
    });
  }

  begin(): void {
    this.session.begin();
  }

  preview(intent: TextStyleLiveEditIntent): void {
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
