import { useWorkspaceOperation } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { createContext, use, type ReactNode } from 'react';
import type { SceneTarget } from '@repo/engine/scene';
import type { OperationResult } from '@repo/workspace/operations';
import { notify } from '@repo/ui-kit/feedback/notify';
import {
  useInstanceOverrideRows,
  type InstanceOverrideRow,
} from '@/features/editor/core/hooks';
import {
  resetInstance as resetInstanceRaw,
  resetInstanceOverrideGroup as resetInstanceOverrideGroupRaw,
} from '@/features/editor/core/operations/component-nodes/resetInstance';
import {
  DETACH_FAILED_MESSAGE,
  detachInstances as detachInstancesRaw,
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
  meta: {
    canDetach: boolean;
    hasOverrides: boolean;
    hasDirectOverrides: boolean;
    resetLabel: 'Reset instance' | 'Reset layer';
  };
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
function fireAndReportFailure(
  operation: Promise<OperationResult>,
  failureMessage: string,
): void {
  void operation
    .then((result) => {
      if (!result.ok) notify(failureMessage, { severity: 'error' });
    })
    .catch(() => notify(failureMessage, { severity: 'error' }));
}

export function useInstanceMenu(): InstanceMenuValue {
  const value = use(InstanceMenuCtx);
  if (!value) {
    throw new Error(
      'InstanceMenu parts must be used within <InstanceMenu.Root>',
    );
  }
  return value;
}

export function InstanceMenuProvider({
  targets,
  children,
}: {
  targets: readonly SceneTarget[];
  children: ReactNode;
}) {
  const detachInstances = useWorkspaceOperation(detachInstancesRaw);
  const resetInstance = useWorkspaceOperation(resetInstanceRaw);
  const resetInstanceOverrideGroup = useWorkspaceOperation(
    resetInstanceOverrideGroupRaw,
  );
  const { rows, hasOverrides } = useInstanceOverrideRows(targets);
  const instanceIds = [
    ...new Set(
      targets.map((target) =>
        target.kind === 'node' ? target.nodeId : target.instanceId,
      ),
    ),
  ];
  const resetLabel = targets.some((target) => target.kind === 'instance-layer')
    ? 'Reset layer'
    : 'Reset instance';
  const canDetach =
    targets.length > 0 && targets.every((target) => target.kind === 'node');

  const value: InstanceMenuValue = {
    state: { rows },
    actions: {
      // Scoped to the ids this menu was handed, NOT to the live selection — the
      // menu names one instance in its header and must act on that one.
      detach: () => {
        if (!canDetach) return;
        fireAndReportFailure(
          detachInstances({ instanceIds }),
          DETACH_FAILED_MESSAGE,
        );
      },
      resetAll: () =>
        fireAndReportFailure(
          resetInstance({ targets, label: resetLabel }),
          RESET_FAILED_MESSAGE,
        ),
      resetRow: (row) =>
        fireAndReportFailure(
          resetInstanceOverrideGroup({
            targets,
            group: row.group,
            label: `Reset ${row.label.toLowerCase()}`,
          }),
          RESET_FAILED_MESSAGE,
        ),
    },
    meta: {
      canDetach,
      hasOverrides,
      hasDirectOverrides: rows.length > 0,
      resetLabel,
    },
  };

  return <InstanceMenuCtx value={value}>{children}</InstanceMenuCtx>;
}
