import { useMemo } from 'react';
import { useFocusTwinReport } from '@/features/focus-mode/core/hooks/useFocusTwinReport';
import {
  collectAggregatedBehavior,
  collectInstanceLayerBehavior,
  type AggregatedBehaviorRow,
} from '@/features/editor/core/operations/behavior/collectAggregatedBehavior';
import { removeBehaviorEntry } from '@/features/editor/core/operations/behavior/removeBehaviorEntry';
import { reportOpFailure } from '@/features/editor/core/operations/reportOpFailure';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { isBehaviorEditable } from './useBehaviorEntries';
import { useWorkspaceCommand } from './useWorkspaceOperation';
import { useSceneGraph, useScenePageId } from './useSelectedScene';
import { useSceneWithVersion } from './useScene';
import { useSelectionActions } from './useSelection';

/**
 * Behavior listed for the selection as a whole, like Selection colors: a
 * container's descendants, a multi-selection's members, an instance's
 * component entries. Recomputed on every scene version, because a descendant's
 * edit does not invalidate the selected targets themselves.
 */
export function useAggregatedBehavior(selection: PropertyPanelSelection): {
  readonly rows: readonly AggregatedBehaviorRow[];
  /** Jump: select the row's owners. */
  select(row: AggregatedBehaviorRow): void;
  /** Warning-row remove: one removal per owner that is not inherited. */
  removeOwned(row: AggregatedBehaviorRow): void;
} {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const pageId = useScenePageId();
  const { version } = useSceneWithVersion();
  const { diagnostics } = useFocusTwinReport();
  const { setSelection } = useSelectionActions();
  const command = useWorkspaceCommand();
  const editable = isBehaviorEditable(selection);
  const { targets, nodeIds } = selection;

  const rows = useMemo(() => {
    void version;
    if (!graph || !pageId) return [];
    const single = targets.length === 1 ? targets[0] : undefined;
    if (single?.target.kind === 'instance-layer') {
      return collectInstanceLayerBehavior({
        pageId,
        graph,
        components: doc.componentIndex,
        layer: single,
        diagnostics,
      });
    }
    return collectAggregatedBehavior({
      pageId,
      graph,
      components: doc.componentIndex,
      rootIds: nodeIds,
      includeRoots: targets.length > 1 || !editable,
      diagnostics,
    });
  }, [doc, graph, pageId, targets, nodeIds, editable, diagnostics, version]);

  return {
    rows,
    select(row) {
      setSelection(row.owners.map((owner) => owner.target));
    },
    removeOwned(row) {
      if (row.inherited) return;
      for (const owner of row.owners) {
        if (owner.target.kind !== 'node') continue;
        reportOpFailure(
          command((context) =>
            removeBehaviorEntry(
              { nodeId: owner.nodeId, entryId: owner.entryId },
              context,
            ),
          ),
          'Remove behavior',
        );
      }
    },
  };
}
