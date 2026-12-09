import { useMemo } from 'react';
import {
  hasComponent,
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  type BehaviorEntry,
  type BehaviorParamValue,
} from '@repo/engine/nodes';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { nodeSceneTarget } from '@repo/engine/scene';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { EDIT_BEHAVIOR_LABEL } from '@/features/editor/core/operations/behavior/commitBehaviorEntries';
import { addBehaviorEntry } from '@/features/editor/core/operations/behavior/addBehaviorEntry';
import { updateBehaviorEntry } from '@/features/editor/core/operations/behavior/updateBehaviorEntry';
import { removeBehaviorEntry } from '@/features/editor/core/operations/behavior/removeBehaviorEntry';
import {
  withBehaviorParamValue,
  type BehaviorEntryPatch,
} from '@/features/editor/core/operations/behavior/behaviorEntryList';
import {
  behaviorEntryWarning,
  type BehaviorWarning,
} from '@/features/editor/core/operations/behavior/collectAggregatedBehavior';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';
import { useBehaviorCommand } from './useBehaviorCommand';
import { useSceneGraph } from './useSelectedScene';
import { useSceneDependencyRevision } from './sceneDependencies';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

const NO_ENTRIES: readonly BehaviorEntry[] = [];

export interface BehaviorTargetFrame {
  readonly id: string;
  readonly name: string;
}

/**
 * Whether the selection's own behavior is edited here: one concrete layer the
 * engine lets this edit reach. An instance's behavior comes from its component,
 * so an instance is listed read-only and edited on the component.
 */
export function isBehaviorEditable(selection: PropertyPanelSelection): boolean {
  const single =
    selection.targets.length === 1 ? selection.targets[0] : undefined;
  return (
    single !== undefined &&
    single.target.kind === 'node' &&
    !hasComponent(single.node, 'instance') &&
    selection.property(PROPERTY_TARGET.behavior).decision.enabled
  );
}

/** The single selected layer's own behavior entries and their edits. */
export function useBehaviorEntries(selection: PropertyPanelSelection): {
  readonly entries: readonly BehaviorEntry[];
  readonly editable: boolean;
  /** The single concrete layer whose own entries these are. */
  readonly nodeId: string | undefined;
  /** The single target's behavior comes from a component (an instance or a layer in one). */
  readonly fromComponent: boolean;
  /** Top-level frames on the page — where a navigate entry can lead. */
  readonly targetFrames: readonly BehaviorTargetFrame[];
  readonly warnings: ReadonlyMap<string, BehaviorWarning>;
  /** False once the layer holds the per-node maximum. */
  readonly canAdd: boolean;
  /** The last refused edit, shown inline until the next success. */
  readonly failure: string | null;
  dismissFailure(): void;
  add(): void;
  update(entryId: string, patch: BehaviorEntryPatch): void;
  /**
   * Set one param's value. Inside a field gesture (a scrub, a picker drag) it
   * previews through the live-edit overlay and lands as one `Edit behavior`
   * undo step on release; a discrete edit commits at once. Numbers are clamped
   * into the param's range.
   */
  setParam(entryId: string, key: string, value: BehaviorParamValue): void;
  remove(entryId: string): void;
} {
  const command = useBehaviorCommand(selection.key);
  const liveEdit = useLiveEditSession();
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const single =
    selection.targets.length === 1 ? selection.targets[0] : undefined;
  const editable = isBehaviorEditable(selection);
  const nodeId =
    single?.target.kind === 'node' ? single.target.nodeId : undefined;
  const entries = single?.node.components.behavior?.entries ?? NO_ENTRIES;

  // The page's root list (navigate targets) and each navigate frame's existence.
  const frameIds = entries.flatMap((entry) =>
    entry.navigate ? [entry.navigate.frameId] : [],
  );
  const revision = useSceneDependencyRevision(
    doc,
    graph,
    frameIds.join('\n'),
    (dependencies, current) => {
      dependencies.childLists.add(null);
      for (const id of current.getRootIds()) dependencies.nodes.add(id);
      for (const id of frameIds) dependencies.nodes.add(id);
    },
    true,
  );

  const targetFrames = useMemo(() => {
    if (!graph) return [];
    return graph.getRootIds().flatMap((id) => {
      const node = graph.getNode(id);
      return node?.type === 'frame' ? [{ id, name: node.name }] : [];
    });
    // `revision` stands in for the root list's mutable contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, revision]);

  const warnings = useMemo(() => {
    const map = new Map<string, BehaviorWarning>();
    if (!graph || !single) return map;
    for (const entry of entries) {
      const warning = behaviorEntryWarning(entry, graph);
      if (warning) map.set(entry.id, warning);
    }
    return map;
    // `revision` stands in for the navigate targets' existence.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, single, entries, revision]);

  const fromComponent =
    single !== undefined &&
    (single.target.kind === 'instance-layer' ||
      hasComponent(single.node, 'instance'));

  return {
    entries,
    editable,
    nodeId,
    fromComponent,
    targetFrames,
    warnings,
    canAdd: editable && entries.length < MAX_BEHAVIOR_ENTRIES_PER_NODE,
    failure: command.failure,
    dismissFailure: command.dismiss,
    add() {
      if (!editable || !nodeId) return;
      void command.run((context) => addBehaviorEntry({ nodeId }, context));
    },
    update(entryId, patch) {
      if (!editable || !nodeId) return;
      void command.run((context) =>
        updateBehaviorEntry({ nodeId, entryId, patch }, context),
      );
    },
    setParam(entryId, key, value) {
      if (!editable || !nodeId || !graph) return;
      // The committed entries, not the previewed ones: each gesture frame
      // re-derives the whole list from the state the gesture started from.
      const current = graph.getNode(nodeId)?.components.behavior?.entries ?? [];
      const next = withBehaviorParamValue(current, entryId, key, value);
      if (!next) return;
      liveEdit.write(EDIT_BEHAVIOR_LABEL, [
        createSetPropertyIntent(
          nodeSceneTarget(nodeId),
          PROPERTY_TARGET.behavior,
          [...next],
        ),
      ]);
    },
    remove(entryId) {
      if (!editable || !nodeId) return;
      void command.run((context) =>
        removeBehaviorEntry({ nodeId, entryId }, context),
      );
    },
  };
}
