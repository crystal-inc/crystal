import {
  applyMarkToYFragment,
  captureTextRelativeRange,
  cloneTextDocFragment,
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
import { LiveEditSession, type LiveEditProjection } from '@repo/renderer';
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
  private readonly sceneContext: import('../workspaceSceneContext').WorkspaceSceneContext;
  private readonly graph: SceneGraph;
  private readonly owner: OverlayOwner;
  private readonly localScene: LocalSceneView;
  private readonly ownedScene: OwnedLocalScene;
  private relativeRange: TextRelativeRange | undefined;
  private activeIntent: TextStyleLiveEditIntent | undefined;
  private unsubscribeGraph: (() => void) | undefined;
  private applyingCommit = false;
  private invalidated = false;
  private projectedNodeIds = new Set<string>();

  constructor(options: {
    readonly doc: WorkspaceDoc;
    readonly pageId: string;
    readonly owner: OverlayOwner;
    readonly localScene: LocalSceneView;
  }) {
    const page = options.doc.getPage(options.pageId);
    if (!page) throw new Error(`Workspace page not found: ${options.pageId}`);
    this.pageId = options.pageId;
    this.sceneContext = { doc: options.doc, page, graph: page.sceneGraph };
    this.graph = page.sceneGraph;
    this.owner = options.owner;
    this.localScene = options.localScene;
    this.ownedScene = options.localScene.forOwner(options.owner);
  }

  capture(): undefined {
    return undefined;
  }

  begin(): void {
    this.relativeRange = undefined;
    this.activeIntent = undefined;
    this.invalidated = false;
    this.projectedNodeIds.clear();
    this.unsubscribeGraph = this.graph.subscribeAll((dirtyIds) => {
      if (this.applyingCommit || !this.activeIntent) return;
      if (
        this.targetNodeIds(this.activeIntent).some((nodeId) =>
          dirtyIds.has(nodeId),
        )
      ) {
        this.reprojectLatest();
      }
    });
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
      const canonical = latest.getNode(intent.scope.nodeId);
      const fragment = canonical?.components.text?.doc;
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
      // Text editors are bound to the canonical Y.XmlFragment by identity.
      // Keep that fragment in place, but route the batch through the mutation
      // capability so every nested Yjs write uses the workspace's tracked
      // origin and therefore forms one undoable action.
      const scene = mutation.scene(this.pageId);
      scene.batchUpdate(() => {
        this.requireTargets(scene, plan.intent);
        for (const nodeId of this.targetNodeIds(plan.intent)) {
          const fragment = scene.getNode(nodeId)!.components.text!.doc;
          const range = this.resolveRange(fragment, plan);
          applyMarkToYFragment(
            fragment,
            plan.intent.markName,
            structuredClone(plan.intent.value),
            {
              tokenRef: plan.intent.tokenRef ?? null,
              ...(range ? { range } : {}),
            },
          );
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
    this.unsubscribeGraph?.();
    this.unsubscribeGraph = undefined;
    this.activeIntent = undefined;
    this.relativeRange = undefined;
    this.projectedNodeIds.clear();
    this.localScene.releaseOwner(this.owner);
  }

  private captureRange(intent: TextStyleLiveEditIntent): void {
    if (intent.scope.kind !== 'range' || this.relativeRange) return;
    const fragment = this.graph.getNode(intent.scope.nodeId)?.components.text
      ?.doc;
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
      this.localScene.releaseOwner(this.owner);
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
      const canonical = this.graph.getNode(nodeId);
      if (!base?.components.text || !canonical?.components.text)
        throw new TextStyleLiveEditTargetChangedError(nodeId);
      const fragment = cloneTextDocFragment(base.components.text.doc);
      const range = this.resolvePreviewRange(
        canonical.components.text.doc,
        intent,
      );
      applyMarkToYFragment(
        fragment,
        intent.markName,
        structuredClone(intent.value),
        {
          tokenRef: intent.tokenRef ?? null,
          ...(range ? { range } : {}),
        },
      );
      patches.set(nodeId, {
        text: { doc: fragment },
        ...this.detachPatch(base, nodeId, intent),
      });
    }
    this.ownedScene.batch(() => {
      for (const nodeId of this.projectedNodeIds)
        this.ownedScene.releaseOverride(nodeId);
      for (const [nodeId, patch] of patches)
        this.ownedScene.overrideNode(nodeId, patch);
    });
    this.projectedNodeIds = targetIds;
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
    readonly owner?: OverlayOwner;
    readonly captureSelection?: () => SelectionSnapshot;
    readonly topLevel?: boolean;
  }) {
    const owner = options.owner ?? Symbol('text-style-live-edit');
    const page = options.doc.getPage(options.pageId);
    if (!page) throw new Error(`Workspace page not found: ${options.pageId}`);
    const projection = new TextStyleLiveEditProjection({
      ...options,
      owner,
    });
    this.session = new LiveEditSession({
      owner,
      projection,
      readLatest: () => page.sceneGraph,
      getCommitIdentity: () => options.doc.getPage(options.pageId)?.sceneGraph,
      runAction: (label, action) =>
        (options.topLevel ? submitWorkspaceAction : runWorkspaceAction)(
          options.doc,
          label,
          action,
          options.captureSelection,
        ),
    });
  }

  begin(): void {
    this.session.begin();
  }

  preview(intent: TextStyleLiveEditIntent): void {
    this.session.preview(intent);
  }

  commit(label: string): Promise<void> {
    return this.session.commit(label);
  }

  cancel(): void {
    this.session.cancel();
  }
}
