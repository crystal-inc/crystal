import {
  asPureReference,
  parseBindingTargetKey,
  replaceReference,
  resolveAndWriteSource,
  rewriteRefsInVariableValue,
  type MaterializedVariable,
  type OwnedVariablePreviewStore,
  type VariableId,
  type VariableLocation,
  type VariablePreviewOwner,
  type VariableStore,
  type ValueSourceWritePort,
} from '@repo/engine/variables';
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
  renameVariableWithConsumers,
  type WorkspaceDoc,
  type WorkspaceMutationContext,
} from '@repo/workspace';
import { runWorkspaceAction } from '../workspaceActions';

type EditableVariableFields = Pick<
  MaterializedVariable,
  'path' | 'name' | 'value' | 'description' | 'scopes'
>;

export interface VariableLiveEditIntent {
  readonly variableId: VariableId;
  readonly expectedLocation: VariableLocation;
  readonly changes: Partial<EditableVariableFields>;
  readonly updateConsumers?: boolean;
}

export interface VariableDependentProjection {
  preview(plan: VariableDependentPreviewPlan): void;
  commit(
    affectedPaths: readonly string[],
    mutation: WorkspaceMutationContext,
  ): void;
  release(): void;
}

export interface VariableDependentPreviewPlan {
  readonly affectedPaths: readonly string[];
  readonly referenceRemap?: {
    readonly oldPath: string;
    readonly newPath: string;
  };
}

class CompositeVariableDependentProjection implements VariableDependentProjection {
  private readonly projections: readonly VariableDependentProjection[];

  constructor(projections: readonly VariableDependentProjection[]) {
    this.projections = projections;
  }

  preview(plan: VariableDependentPreviewPlan): void {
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

class VariableDependentNodeProjection implements VariableDependentProjection {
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

  preview(plan: VariableDependentPreviewPlan): void {
    const nodeIds = new Set<string>();
    for (const path of plan.affectedPaths) {
      for (const address of this.doc.valueSourceIndex.getConsumersForVariable(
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
    referenceRemap: VariableDependentPreviewPlan['referenceRemap'],
  ): LocalSceneComponentPatch {
    const graph = new ProjectedNodeWritePort(base);
    const overrides = this.collectModeOverrides(base.id);
    const snapshot = this.doc.variableStore.getResolutionSnapshot(
      overrides ? { modeOverrides: overrides } : undefined,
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
          this.doc.variableStore.getBaseFontSize(),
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
      const overrides = node.components.variableModeOverrides?.overrides;
      if (overrides) {
        merged ??= {};
        for (const [collectionId, modeId] of Object.entries(overrides)) {
          if (!(collectionId in merged)) merged[collectionId] = modeId;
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

class CanonicalVariableDependentProjection implements VariableDependentProjection {
  private readonly doc: WorkspaceDoc;
  private readonly owner: VariablePreviewOwner;

  constructor(doc: WorkspaceDoc, owner: VariablePreviewOwner) {
    this.doc = doc;
    this.owner = owner;
  }

  preview(): void {}

  commit(
    affectedPaths: readonly string[],
    mutation: WorkspaceMutationContext,
  ): void {
    propagateValueSources(this.doc, mutation, new Set(affectedPaths), {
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

interface VariableCommitPlan {
  readonly intent: VariableLiveEditIntent;
  readonly affectedPaths: readonly string[];
}

export class VariableLiveEditTargetChangedError extends Error {
  constructor(variableId: VariableId) {
    super(`Variable live-edit target changed before commit: ${variableId}`);
    this.name = 'VariableLiveEditTargetChangedError';
  }
}

function sameLocation(
  left: VariableLocation,
  right: VariableLocation,
): boolean {
  return left.setId === right.setId && left.path === right.path;
}

function mergeChanges(
  variable: MaterializedVariable,
  changes: Partial<EditableVariableFields>,
): MaterializedVariable {
  return Object.freeze({
    ...variable,
    ...structuredClone(changes),
    id: variable.id,
    setId: variable.setId,
  });
}

function requireTarget(
  store: VariableStore,
  variableId: VariableId,
  expectedLocation: VariableLocation,
): MaterializedVariable {
  const located = store.getVariableLocation(variableId);
  if (
    located.kind !== 'Found' ||
    !sameLocation(located.location, expectedLocation)
  ) {
    throw new VariableLiveEditTargetChangedError(variableId);
  }
  const variable = store.getVariable(variableId);
  if (!variable) throw new VariableLiveEditTargetChangedError(variableId);
  return variable;
}

class VariableLiveEditProjection implements LiveEditProjection<
  VariableLiveEditIntent,
  undefined,
  VariableStore,
  VariableCommitPlan,
  WorkspaceMutationContext
> {
  private readonly store: VariableStore;
  private readonly doc: WorkspaceDoc;
  private readonly previewStore: OwnedVariablePreviewStore;
  private readonly dependents: VariableDependentProjection;
  private activeTarget:
    | {
        readonly variableId: VariableId;
        readonly expectedLocation: VariableLocation;
      }
    | undefined;
  private unsubscribeStore: (() => void) | undefined;
  private ownedStateReleased = false;
  private targetInvalidated = false;
  private applyingCommit = false;

  constructor(
    doc: WorkspaceDoc,
    owner: VariablePreviewOwner,
    dependents: VariableDependentProjection,
  ) {
    this.doc = doc;
    this.store = doc.variableStore;
    this.previewStore = doc.variableStore.getPreviewStore().forOwner(owner);
    this.dependents = dependents;
  }

  capture(_store: VariableStore): undefined {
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

  preview(_owner: OverlayOwner, intent: VariableLiveEditIntent): void {
    if (this.targetInvalidated)
      throw new VariableLiveEditTargetChangedError(intent.variableId);
    const variable = requireTarget(
      this.store,
      intent.variableId,
      intent.expectedLocation,
    );
    this.activeTarget = {
      variableId: intent.variableId,
      expectedLocation: intent.expectedLocation,
    };
    const projected = mergeChanges(variable, intent.changes);
    const referenceRemap = this.referenceRemap(variable, projected, intent);
    this.previewStore.batch(() => {
      this.previewStore.clear();
      for (const [, set] of this.store.getSets()) {
        for (const canonical of set.variables.values()) {
          const candidate =
            canonical.id === variable.id ? projected : canonical;
          const effective = referenceRemap
            ? this.rewriteVariableReferences(candidate, referenceRemap)
            : candidate;
          if (effective !== canonical) this.previewStore.set(effective);
        }
      }
    });
    this.dependents.preview({
      affectedPaths: this.affectedPaths(variable.path, projected.path),
      ...(referenceRemap ? { referenceRemap } : {}),
    });
  }

  prepareCommit(
    intent: VariableLiveEditIntent,
    _snapshot: undefined,
    latest: VariableStore,
  ): VariableCommitPlan {
    const variable = requireTarget(
      latest,
      intent.variableId,
      intent.expectedLocation,
    );
    const merged = mergeChanges(variable, intent.changes);
    const referenceRemap = this.referenceRemap(variable, merged, intent);
    const next = referenceRemap
      ? this.rewriteVariableReferences(merged, referenceRemap)
      : merged;
    this.assertWritable(latest, variable, next);
    return Object.freeze({
      intent: Object.freeze(structuredClone(intent)),
      affectedPaths: this.affectedPaths(variable.path, next.path),
    });
  }

  applyCommit(
    plan: VariableCommitPlan,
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
    plan: VariableCommitPlan,
    mutation: WorkspaceMutationContext,
  ): void {
    const store = mutation.variables();
    const current = requireTarget(
      store,
      plan.intent.variableId,
      plan.intent.expectedLocation,
    );
    const merged = mergeChanges(current, plan.intent.changes);
    const referenceRemap = this.referenceRemap(current, merged, plan.intent);
    const next = referenceRemap
      ? this.rewriteVariableReferences(merged, referenceRemap)
      : merged;
    this.assertWritable(store, current, next);
    if (next.path !== current.path) {
      this.activeTarget = {
        variableId: current.id,
        expectedLocation: { setId: current.setId, path: next.path },
      };
    }

    if (next.path !== current.path) {
      const rename = renameVariableWithConsumers(
        this.doc,
        mutation,
        current.id,
        current.path,
        next.path,
        { updateConsumers: plan.intent.updateConsumers ?? true },
      );
      if (rename.conflict)
        throw new Error(`Variable rename failed: ${rename.failure.reason}`);
    }
    const write = store.setVariable(current.setId, current.id, next);
    if (!write.ok) throw new Error(`Variable write failed: ${write.reason}`);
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
    const located = this.store.getVariableLocation(target.variableId);
    if (
      located.kind === 'Found' &&
      sameLocation(located.location, target.expectedLocation) &&
      this.store.getVariable(target.variableId)
    ) {
      return;
    }
    this.targetInvalidated = true;
    this.unsubscribeStore?.();
    this.unsubscribeStore = undefined;
    this.releaseOwnedState();
  }

  private affectedPaths(...paths: readonly string[]): readonly string[] {
    return this.store.getAffectedVariablePaths(paths);
  }

  private referenceRemap(
    current: MaterializedVariable,
    next: MaterializedVariable,
    intent: VariableLiveEditIntent,
  ): VariableDependentPreviewPlan['referenceRemap'] {
    if (current.path === next.path || intent.updateConsumers === false)
      return undefined;
    return Object.freeze({ oldPath: current.path, newPath: next.path });
  }

  private rewriteVariableReferences(
    variable: MaterializedVariable,
    remap: NonNullable<VariableDependentPreviewPlan['referenceRemap']>,
  ): MaterializedVariable {
    const value = rewriteRefsInVariableValue(
      variable.value,
      remap.oldPath,
      remap.newPath,
    );
    return value === variable.value
      ? variable
      : Object.freeze({ ...variable, value });
  }

  private assertWritable(
    store: VariableStore,
    current: MaterializedVariable,
    next: MaterializedVariable,
  ): void {
    if (next.path !== current.path) {
      const rename = store.preflightVariableRename(
        current.id,
        current.path,
        next.path,
      );
      if (!rename.ok)
        throw new Error(`Variable rename failed: ${rename.reason}`);
    }
    const write = store.preflightVariableWrite(current.setId, current.id, next);
    if (
      !write.ok &&
      !(next.path !== current.path && write.reason === 'StaleSource')
    ) {
      throw new Error(`Variable write failed: ${write.reason}`);
    }
  }
}

/** Variable-domain specialization of the shared one-shot live-edit lifecycle. */
export class VariableLiveEditSession {
  private readonly session: LiveEditSession<
    VariableLiveEditIntent,
    undefined,
    VariableStore,
    VariableCommitPlan,
    WorkspaceMutationContext
  >;

  constructor(options: {
    readonly doc: WorkspaceDoc;
    readonly dependents?: VariableDependentProjection;
    readonly localScene?: LocalSceneView;
    readonly pageId?: string;
    readonly owner?: VariablePreviewOwner;
  }) {
    const owner = options.owner ?? Symbol('variable-live-edit');
    const dependents: VariableDependentProjection[] = [
      new CanonicalVariableDependentProjection(options.doc, owner),
    ];
    if (options.localScene) {
      if (!options.pageId)
        throw new Error('Variable node preview requires an explicit page ID');
      dependents.push(
        new VariableDependentNodeProjection({
          doc: options.doc,
          pageId: options.pageId,
          owner,
          localScene: options.localScene,
        }),
      );
    }
    if (options.dependents) dependents.push(options.dependents);
    const dependentProjection = new CompositeVariableDependentProjection(
      dependents,
    );
    const projection = new VariableLiveEditProjection(
      options.doc,
      owner,
      dependentProjection,
    );
    this.session = new LiveEditSession({
      owner,
      projection,
      readLatest: () => options.doc.variableStore,
      getCommitIdentity: () => options.doc,
      runAction: (label, action) =>
        runWorkspaceAction(options.doc, label, action),
    });
  }

  begin(): void {
    this.session.begin();
  }

  preview(intent: VariableLiveEditIntent): void {
    this.session.preview(intent);
  }

  commit(label: string): Promise<void> {
    return this.session.commit(label);
  }

  cancel(): void {
    this.session.cancel();
  }
}
