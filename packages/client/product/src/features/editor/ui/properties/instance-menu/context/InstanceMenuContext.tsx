import { createContext, use, type ReactNode } from 'react';
import {
  listInstanceOverrides,
  mergeInstanceOverrides,
  type InstanceOverrideRow,
} from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { OperationResult } from '@repo/workspace/operations';
import { notify } from '@repo/ui-kit/feedback/notify';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import {
  resetInstance,
  resetInstanceOverrides,
} from '@/features/editor/core/operations/component-nodes/resetInstance';
import {
  DETACH_FAILED_MESSAGE,
  detachInstances,
} from '@/features/editor/core/operations/component-nodes/detachInstance';

/**
 * What the instance menu knows, in the `{ state, actions, meta }` shape the
 * other compounds use. Items read this and gate themselves, so the same item
 * components can be mounted in the canvas or layer menu later without any of
 * them learning where they are.
 */
interface InstanceMenuValue {
  state: { rows: readonly InstanceOverrideRow[] };
  actions: {
    detach: () => void;
    resetAll: () => void;
    resetRow: (row: InstanceOverrideRow) => void;
  };
  // The ids stay OUT of here. Every action is already scoped to them, so
  // publishing them would only invite an item to re-derive what it was handed.
  meta: { hasOverrides: boolean };
}

/**
 * What the user is told when a reset does not happen.
 *
 * Resetting everything and resetting one row are the same promise to the user —
 * the thing they picked did not change back — so they say it with one sentence.
 * Local to this file, unlike `DETACH_FAILED_MESSAGE`, because the menu is the
 * only surface that resets; an entry point outside it would move this beside the
 * operation for the same reason detach's already is.
 */
const RESET_FAILED_MESSAGE = 'Reset failed';

const InstanceMenuCtx = createContext<InstanceMenuValue | null>(null);

/**
 * The other nodes an instance's overrides are computed from — the variant it
 * shows and the component that names its properties.
 */
function relatedNodeIds(nodes: readonly BaseNode[]): readonly string[] {
  return nodes.flatMap((node) => {
    const instance = node.components.instance;
    return instance ? [instance.activeVariantId, instance.mainComponentId] : [];
  });
}

/**
 * Fire a menu action and say so when it fails.
 *
 * Selecting a row closes the menu and nothing else moves on screen, so an
 * operation that reported a failure into a dropped promise is indistinguishable
 * from a row that never fired — the same reason the ⌥⌘B shortcut toasts.
 *
 * The `.catch` is the helper's own, so it stays correct on its own terms rather
 * than on the current fact that every operation wired to it happens to be
 * total: a REJECTED one would otherwise be silent on screen and an unhandled
 * rejection in the console, which is the defect this reporting exists to fix.
 */
function fireAndReportFailure(operation: Promise<OperationResult>, failureMessage: string): void {
  void operation
    .then((result) => {
      if (!result.ok) notify(failureMessage, { error: true });
    })
    .catch(() => notify(failureMessage, { error: true }));
}

export function useInstanceMenu(): InstanceMenuValue {
  const value = use(InstanceMenuCtx);
  if (!value) {
    throw new Error('InstanceMenu parts must be used within <InstanceMenu.Root>');
  }
  return value;
}

export function InstanceMenuProvider({
  instanceIds,
  children,
}: {
  instanceIds: readonly string[];
  children: ReactNode;
}) {
  // Per-node subscription rather than the store's `version` counter: the store
  // documents that a global version selector caches badly under the React
  // Compiler, and these ARE the nodes whose changes change the rows — a reset
  // writes to the instance, and the menu has to re-read right after.
  const nodes = useSceneNodes(instanceIds);
  // An override is a DISAGREEMENT, so both sides of it move the rows: the
  // variant supplies the name and size being compared against, and the main
  // component supplies the property definitions a value is named by. Renaming a
  // variant can make an instance stop overriding its name without the instance
  // being touched at all, so those nodes are subscribed to as well. The result
  // is unused — the graph read below is the one that produces the rows; this
  // call is here to make those writes wake the menu.
  useSceneNodes(relatedNodeIds(nodes));
  // Resolving each instance's variant needs the graph itself; its identity only
  // changes on a page switch, which remounts everything below anyway.
  const graph = useSceneStore((s) => s.graph);

  const rows =
    graph === null
      ? []
      : mergeInstanceOverrides(nodes.map((node) => listInstanceOverrides(graph, node)));

  const value: InstanceMenuValue = {
    state: { rows },
    actions: {
      // Scoped to the ids this menu was handed, NOT to the live selection — the
      // menu names one instance in its header and must act on that one.
      detach: () => fireAndReportFailure(detachInstances({ instanceIds }), DETACH_FAILED_MESSAGE),
      resetAll: () => fireAndReportFailure(resetInstance({ instanceIds }), RESET_FAILED_MESSAGE),
      resetRow: (row) =>
        fireAndReportFailure(
          resetInstanceOverrides({ instanceIds, overrides: row.overrides }),
          RESET_FAILED_MESSAGE,
        ),
    },
    meta: { hasOverrides: rows.length > 0 },
  };

  return <InstanceMenuCtx value={value}>{children}</InstanceMenuCtx>;
}
