import type { AlignAxis, AlignAnchor } from '@repo/engine/operations';
import { useWorkspaceCommand } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useSceneSelection } from '@/features/editor/core/hooks/useSelection';
import { useAlignmentAvailability } from '@/features/editor/core/hooks/useAlignmentAvailability';
import { useCallback, useState, type MouseEventHandler } from 'react';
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
import {
  ActionButton,
  ActionStrip,
  ActionStripGroup,
} from '../components/ActionGroup';

/**
 * Alignment and distribution of a child or a multi-selection: one row across
 * the panel, above the Layout section.
 *
 * The row mirrors `useAlignmentAvailability`. With several layers, one of
 * them placed by auto layout, the align buttons stay visible but unavailable
 * and say why. While Shift is held over the row, the align buttons show
 * whether aligning within each parent would move anything.
 *
 * Each button delegates to the matching interactive wrapper in
 * `core/operations/interactive/`, which reads the current selection and
 * routes through the canonical `alignSelection`/`distributeSelection`
 * surface op (one undo entry per button).
 */
export function AlignDistributeInputs({ ids }: { ids: readonly string[] }) {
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
  if (align === 'unavailable') return null;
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
      className='px-4'
      onPointerEnter={(event) => {
        setPointerInside(true);
        setShiftHeld(event.shiftKey);
      }}
      onPointerMove={(event) => setShiftHeld(event.shiftKey)}
      onPointerLeave={() => {
        setPointerInside(false);
        setShiftHeld(false);
      }}
    >
      <ActionStrip>
        <ActionStripGroup label='Align horizontally'>
          <ActionButton
            label='Align left'
            disabled={!canAlign}
            unavailableReason={alignUnavailableReason}
            onClick={alignAction('horizontal', 'start')}
            icon={<AlignStartVertical size={14} />}
          />
          <ActionButton
            label='Align center horizontally'
            disabled={!canAlign}
            unavailableReason={alignUnavailableReason}
            onClick={alignAction('horizontal', 'center')}
            icon={<AlignCenterVertical size={14} />}
          />
          <ActionButton
            label='Align right'
            disabled={!canAlign}
            unavailableReason={alignUnavailableReason}
            onClick={alignAction('horizontal', 'end')}
            icon={<AlignEndVertical size={14} />}
          />
        </ActionStripGroup>
        <ActionStripGroup label='Align vertically'>
          <ActionButton
            label='Align top'
            disabled={!canAlign}
            unavailableReason={alignUnavailableReason}
            onClick={alignAction('vertical', 'start')}
            icon={<AlignStartHorizontal size={14} />}
          />
          <ActionButton
            label='Align center vertically'
            disabled={!canAlign}
            unavailableReason={alignUnavailableReason}
            onClick={alignAction('vertical', 'center')}
            icon={<AlignCenterHorizontal size={14} />}
          />
          <ActionButton
            label='Align bottom'
            disabled={!canAlign}
            unavailableReason={alignUnavailableReason}
            onClick={alignAction('vertical', 'end')}
            icon={<AlignEndHorizontal size={14} />}
          />
        </ActionStripGroup>
        <ActionStripGroup label='Distribute'>
          <ActionButton
            label='Distribute horizontal'
            disabled={!canDistribute}
            onClick={() =>
              void submit((context) =>
                distributeFromSelection('horizontal', context, selection),
              )
            }
            icon={<AlignHorizontalDistributeCenter size={14} />}
          />
          <ActionButton
            label='Distribute vertical'
            disabled={!canDistribute}
            onClick={() =>
              void submit((context) =>
                distributeFromSelection('vertical', context, selection),
              )
            }
            icon={<AlignVerticalDistributeCenter size={14} />}
          />
        </ActionStripGroup>
      </ActionStrip>
    </div>
  );
}

const PLACED_BY_LAYOUT = 'Placed by auto layout — set alignment on the frame';
const NO_PARENT = 'These layers are on the page: no parent to align within';
