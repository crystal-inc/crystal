import { Tooltip } from '@repo/ui-kit/overlays';
import { useWorkspaceCommand } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useSceneSelection } from '@/features/editor/core/hooks/useSelection';
import type { ReactNode } from 'react';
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
 * property panel for any multi-selection (`ids.length >= 2`).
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
  if (ids.length < 2) return null;
  const canDistribute = ids.length >= 3;

  return (
    <div
      className='flex items-center gap-0.5 px-3 py-2'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <AlignButton
        label='Align left'
        onClick={() =>
          void submit((context) =>
            alignFromSelection('horizontal', 'start', context, selection),
          )
        }
        icon={<AlignStartVertical size={14} />}
      />
      <AlignButton
        label='Align center horizontally'
        onClick={() =>
          void submit((context) =>
            alignFromSelection('horizontal', 'center', context, selection),
          )
        }
        icon={<AlignCenterVertical size={14} />}
      />
      <AlignButton
        label='Align right'
        onClick={() =>
          void submit((context) =>
            alignFromSelection('horizontal', 'end', context, selection),
          )
        }
        icon={<AlignEndVertical size={14} />}
      />
      <AlignButton
        label='Align top'
        onClick={() =>
          void submit((context) =>
            alignFromSelection('vertical', 'start', context, selection),
          )
        }
        icon={<AlignStartHorizontal size={14} />}
      />
      <AlignButton
        label='Align center vertically'
        onClick={() =>
          void submit((context) =>
            alignFromSelection('vertical', 'center', context, selection),
          )
        }
        icon={<AlignCenterHorizontal size={14} />}
      />
      <AlignButton
        label='Align bottom'
        onClick={() =>
          void submit((context) =>
            alignFromSelection('vertical', 'end', context, selection),
          )
        }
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
  onClick: () => void;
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
