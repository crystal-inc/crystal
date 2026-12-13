import type { AlignAxis, AlignAnchor } from '@repo/engine/operations';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useWorkspaceCommand } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useSceneSelection } from '@/features/editor/core/hooks/useSelection';
import { useAlignmentAvailability } from '@/features/editor/core/hooks/useAlignmentAvailability';
import type { MouseEventHandler, ReactNode } from 'react';
import {
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
} from '@repo/ui-kit/icons';
import {
  alignFromSelection,
  distributeFromSelection,
} from '@/features/editor/core/operations/interactive';

/**
 * Toolbar-style strip of alignment + distribution actions shown above the
 * property panel for a child or multi-selection.
 *
 * Each button delegates to the matching interactive wrapper in
 * `core/operations/interactive/`, which reads the current selection and
 * routes through the canonical `alignSelection`/`distributeSelection`
 * surface op (one undo entry per button).
 */
export function AlignDistributeSection({
  ids,
  action,
}: {
  ids: readonly string[];
  action?: ReactNode;
}) {
  const submit = useWorkspaceCommand();
  const selection = useSceneSelection();
  const { canAlign, canDistribute } = useAlignmentAvailability(ids);
  if (!canAlign && !action) return null;
  const align =
    (
      axis: AlignAxis,
      anchor: AlignAnchor,
    ): MouseEventHandler<HTMLButtonElement> =>
    ({ shiftKey }) =>
      void submit((context) =>
        alignFromSelection(
          axis,
          anchor,
          context,
          selection,
          shiftKey ? 'parent' : undefined,
        ),
      );

  return (
    <div
      className='flex items-center gap-0.5 px-3 py-2'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <AlignButton
        label='Align left'
        disabled={!canAlign}
        onClick={align('horizontal', 'start')}
        icon={<AlignStartVertical size={14} />}
      />
      <AlignButton
        label='Align center horizontally'
        disabled={!canAlign}
        onClick={align('horizontal', 'center')}
        icon={<AlignCenterVertical size={14} />}
      />
      <AlignButton
        label='Align right'
        disabled={!canAlign}
        onClick={align('horizontal', 'end')}
        icon={<AlignEndVertical size={14} />}
      />
      <AlignButton
        label='Align top'
        disabled={!canAlign}
        onClick={align('vertical', 'start')}
        icon={<AlignStartHorizontal size={14} />}
      />
      <AlignButton
        label='Align center vertically'
        disabled={!canAlign}
        onClick={align('vertical', 'center')}
        icon={<AlignCenterHorizontal size={14} />}
      />
      <AlignButton
        label='Align bottom'
        disabled={!canAlign}
        onClick={align('vertical', 'end')}
        icon={<AlignEndHorizontal size={14} />}
      />
      <AlignButton
        label='Distribute horizontal'
        disabled={!canDistribute}
        onClick={() =>
          void submit((context) =>
            distributeFromSelection('horizontal', context, selection),
          )
        }
        icon={<AlignHorizontalDistributeCenter size={14} />}
      />
      <AlignButton
        label='Distribute vertical'
        disabled={!canDistribute}
        onClick={() =>
          void submit((context) =>
            distributeFromSelection('vertical', context, selection),
          )
        }
        icon={<AlignVerticalDistributeCenter size={14} />}
      />
      {action && <div className='ml-auto'>{action}</div>}
    </div>
  );
}

function AlignButton({
  label,
  icon,
  onClick,
  disabled,
}: {
  label: string;
  icon: ReactNode;
  onClick: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
}) {
  return (
    <Tooltip label={label} size='compact'>
      <button
        type='button'
        aria-label={label}
        onClick={onClick}
        disabled={disabled}
        className='inline-flex h-6 w-6 items-center justify-center rounded text-foreground-secondary hover:bg-bg-tertiary disabled:opacity-30 disabled:hover:bg-transparent'
      >
        {icon}
      </button>
    </Tooltip>
  );
}
