import { createContext, use, type ReactNode } from 'react';
import {
  groupInstanceOverrides,
  instanceOverrides,
  type InstanceOverrideRow,
} from '@repo/engine/scene';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import {
  resetInstance,
  resetInstanceOverride,
} from '@/features/editor/core/operations/component-nodes/resetInstance';
import { detachInstances } from '@/features/editor/core/operations/component-nodes/detachInstance';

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
  meta: { instanceIds: readonly string[]; hasOverrides: boolean };
}

const InstanceMenuCtx = createContext<InstanceMenuValue | null>(null);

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
  // Resolving each instance's variant needs the graph itself; its identity only
  // changes on a page switch, which remounts everything below anyway.
  const graph = useSceneStore((s) => s.graph);

  const rows =
    graph === null
      ? []
      : groupInstanceOverrides(nodes.map((node) => instanceOverrides(graph, node)));

  const value: InstanceMenuValue = {
    state: { rows },
    actions: {
      // Scoped to the ids this menu was handed, NOT to the live selection — the
      // menu names one instance in its header and must act on that one.
      detach: () => void detachInstances({ instanceIds }),
      resetAll: () => void resetInstance({ instanceIds }),
      resetRow: (row) => void resetInstanceOverride({ instanceIds, overrides: row.overrides }),
    },
    meta: { instanceIds, hasOverrides: rows.length > 0 },
  };

  return <InstanceMenuCtx value={value}>{children}</InstanceMenuCtx>;
}
