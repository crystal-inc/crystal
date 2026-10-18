import { useMemo } from 'react';
import {
  hasComponent,
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  type BehaviorEntry,
} from '@repo/engine/nodes';
import { useFocusTwinReport } from '@/features/focus-mode/core/hooks/useFocusTwinReport';
import { addBehaviorEntry } from '@/features/editor/core/operations/behavior/addBehaviorEntry';
import { updateBehaviorEntry } from '@/features/editor/core/operations/behavior/updateBehaviorEntry';
import { removeBehaviorEntry } from '@/features/editor/core/operations/behavior/removeBehaviorEntry';
import type { BehaviorEntryPatch } from '@/features/editor/core/operations/behavior/behaviorEntryList';
import {
  behaviorEntryWarning,
  type BehaviorWarning,
} from '@/features/editor/core/operations/behavior/collectAggregatedBehavior';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';
import { useBehaviorCommand } from './useBehaviorCommand';
import { useSceneGraph } from './useSelectedScene';
import { useSceneWithVersion } from './useScene';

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
  const single = selection.targets.length === 1 ? selection.targets[0] : undefined;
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
  remove(entryId: string): void;
} {
  const command = useBehaviorCommand(selection.key);
  const graph = useSceneGraph();
  const { version } = useSceneWithVersion();
  const { diagnostics } = useFocusTwinReport();
  const single = selection.targets.length === 1 ? selection.targets[0] : undefined;
  const editable = isBehaviorEditable(selection);
  const nodeId = single?.target.kind === 'node' ? single.target.nodeId : undefined;
  const entries = single?.node.components.behavior?.entries ?? NO_ENTRIES;

  const targetFrames = useMemo(() => {
    void version;
    if (!graph) return [];
    return graph.getRootIds().flatMap((id) => {
      const node = graph.getNode(id);
      return node?.type === 'frame' ? [{ id, name: node.name }] : [];
    });
  }, [graph, version]);

  const warnings = useMemo(() => {
    void version;
    const map = new Map<string, BehaviorWarning>();
    if (!graph || !single) return map;
    for (const entry of entries) {
      const warning = behaviorEntryWarning(entry, single.node.id, graph, diagnostics);
      if (warning) map.set(entry.id, warning);
    }
    return map;
  }, [graph, single, entries, diagnostics, version]);

  const fromComponent =
    single !== undefined &&
    (single.target.kind === 'instance-layer' ||
      hasComponent(single.node, 'instance'));

  return {
    entries,
    editable,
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
    remove(entryId) {
      if (!editable || !nodeId) return;
      void command.run((context) =>
        removeBehaviorEntry({ nodeId, entryId }, context),
      );
    },
  };
}
