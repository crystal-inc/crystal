import type { AlignAxis, AlignAnchor } from '@repo/engine/operations';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useWorkspaceCommand } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useSceneSelection } from '@/features/editor/core/hooks/useSelection';
import { useAlignmentAvailability } from '@/features/editor/core/hooks/useAlignmentAvailability';
import {
  useCallback,
  useState,
  type MouseEventHandler,
  type ReactNode,
} from 'react';
import { useWindowEvent } from '@repo/shared/react';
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
 * The strip mirrors `useAlignmentAvailability`. With several layers, one of
 * them placed by auto layout, the align buttons stay visible but unavailable
 * and say why. While Shift is held over the strip, the align buttons show
 * whether aligning within each parent would move anything.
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
  const { align, canAlignToParent, canDistribute } =
    useAlignmentAvailability(ids);
  const [pointerInside, setPointerInside] = useState(false);
  const [shiftHeld, setShiftHeld] = useState(false);
  const trackShift = useCallback(
    (event: KeyboardEvent) => setShiftHeld(event.shiftKey),
    [],
  );
  useWindowEvent('keydown', trackShift, pointerInside);
  useWindowEvent('keyup', trackShift, pointerInside);
  if (align === 'unavailable' && !action) return null;
  const canAlign = align === 'available';
  const alignUnavailableReason =
    align === 'placed-by-layout'
      ? PLACED_BY_LAYOUT
      : canAlign && shiftHeld && !canAlignToParent
        ? NO_PARENT
        : undefined;
  const alignAction =
    (
      axis: AlignAxis,
      anchor: AlignAnchor,
    ): MouseEventHandler<HTMLButtonElement> =>
    ({ shiftKey }) => {
      if (shiftKey && !canAlignToParent) return;
      void submit((context) =>
        alignFromSelection(
          axis,
          anchor,
          context,
          selection,
          shiftKey ? 'parent' : undefined,
        ),
      );
    };

  return (
    <div
      className='flex items-center gap-0.5 px-3 py-2'
      onPointerEnter={(event) => {
        setPointerInside(true);
        setShiftHeld(event.shiftKey);
      }}
      onPointerMove={(event) => setShiftHeld(event.shiftKey)}
      onPointerLeave={() => {
        setPointerInside(false);
        setShiftHeld(false);
      }}
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <AlignButton
        label='Align left'
        disabled={!canAlign}
        unavailableReason={alignUnavailableReason}
        onClick={alignAction('horizontal', 'start')}
        icon={<AlignStartVertical size={14} />}
      />
      <AlignButton
        label='Align center horizontally'
        disabled={!canAlign}
        unavailableReason={alignUnavailableReason}
        onClick={alignAction('horizontal', 'center')}
        icon={<AlignCenterVertical size={14} />}
      />
      <AlignButton
        label='Align right'
        disabled={!canAlign}
        unavailableReason={alignUnavailableReason}
        onClick={alignAction('horizontal', 'end')}
        icon={<AlignEndVertical size={14} />}
      />
      <AlignButton
        label='Align top'
        disabled={!canAlign}
        unavailableReason={alignUnavailableReason}
        onClick={alignAction('vertical', 'start')}
        icon={<AlignStartHorizontal size={14} />}
      />
      <AlignButton
        label='Align center vertically'
        disabled={!canAlign}
        unavailableReason={alignUnavailableReason}
        onClick={alignAction('vertical', 'center')}
        icon={<AlignCenterHorizontal size={14} />}
      />
      <AlignButton
        label='Align bottom'
        disabled={!canAlign}
        unavailableReason={alignUnavailableReason}
        onClick={alignAction('vertical', 'end')}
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

const PLACED_BY_LAYOUT = 'Placed by auto layout — set alignment on the frame';
const NO_PARENT = 'These layers are on the page: no parent to align within';

/**
 * An unavailable button with a reason stays focusable and hoverable, so its
 * tooltip can give the reason; one without a reason is simply disabled.
 */
function AlignButton({
  label,
  icon,
  onClick,
  disabled,
  unavailableReason,
}: {
  label: string;
  icon: ReactNode;
  onClick: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  unavailableReason?: string;
}) {
  const button = (
    <button
      type='button'
      aria-label={label}
      aria-disabled={unavailableReason ? true : undefined}
      onClick={unavailableReason ? undefined : onClick}
      disabled={!unavailableReason && disabled}
      className='inline-flex h-6 w-6 items-center justify-center rounded text-foreground-secondary hover:bg-bg-tertiary disabled:opacity-30 disabled:hover:bg-transparent aria-disabled:cursor-not-allowed aria-disabled:opacity-30 aria-disabled:hover:bg-transparent'
    >
      {icon}
    </button>
  );
  return unavailableReason ? (
    <Tooltip description={unavailableReason} size='compact'>
      {button}
    </Tooltip>
  ) : (
    <Tooltip label={label} size='compact'>
      {button}
    </Tooltip>
  );
}
