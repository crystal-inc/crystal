import type { ReactNode } from 'react';
import type { FlexLayout } from '@repo/engine/layout';
import { PaddingHorizontalIcon, PaddingVerticalIcon } from '@repo/ui-kit/icons';
import {
  isMixed,
  valueOrFallback,
  type WithMixed,
} from '@/features/editor/core/utils/mixed';
import { formatFieldNumber } from '@/features/editor/core/values/resolve/format';
import { FIELD_WITH_END_INPUT, FieldWithEnd } from '../components/FieldWithEnd';
import { Properties } from '../index';
import { PropertyInput } from './PropertyInput';
import type { NumberEditBinding } from './NumberEditBinding';

type PaddingSelection = {
  readonly paddingTop: WithMixed<number>;
  readonly paddingRight: WithMixed<number>;
  readonly paddingBottom: WithMixed<number>;
  readonly paddingLeft: WithMixed<number>;
};

interface PaddingPairInputsProps {
  layout: PaddingSelection;
  onCommit: (partial: Partial<FlexLayout['padding']>) => void;
  horizontalEdit?: NumberEditBinding;
  verticalEdit?: NumberEditBinding;
  /** What splits the pair into its four sides, at the end of the row. */
  end?: ReactNode;
  /** The field of each side, in place of the pair once it is split. */
  sides?: Readonly<Record<'top' | 'right' | 'bottom' | 'left', ReactNode>>;
}

export function PaddingPairInputs({
  layout,
  onCommit,
  horizontalEdit,
  verticalEdit,
  end,
  sides,
}: PaddingPairInputsProps) {
  const horizontalMixed =
    isMixed(layout.paddingLeft) || isMixed(layout.paddingRight);
  const verticalMixed =
    isMixed(layout.paddingTop) || isMixed(layout.paddingBottom);
  const horizontalDisplay = horizontalMixed
    ? undefined
    : pairDisplay(layout.paddingLeft as number, layout.paddingRight as number);
  const verticalDisplay = verticalMixed
    ? undefined
    : pairDisplay(layout.paddingTop as number, layout.paddingBottom as number);

  // One grid for both sets, so the control that switches them stays the same
  // element, and keeps the focus it was pressed with.
  return (
    <div className='grid min-w-0 grid-cols-2 gap-2'>
      <Properties.Stack>
        {sides ? (
          <>
            {sides.left}
            {sides.right}
          </>
        ) : (
          <PropertyInput
            label={<PaddingHorizontalIcon />}
            ariaLabel='Padding left and right'
            labelTooltip='padding left/right'
            value={valueOrFallback<number>(layout.paddingLeft, 0)}
            mixed={horizontalMixed}
            displayValueOverride={horizontalDisplay}
            onChange={(value) => onCommit({ left: value, right: value })}
            editBinding={horizontalEdit}
            min={0}
          />
        )}
      </Properties.Stack>
      <Properties.Stack>
        <FieldWithEnd end={end}>
          {sides ? (
            sides.top
          ) : (
            <PropertyInput
              key='pair'
              label={<PaddingVerticalIcon />}
              ariaLabel='Padding top and bottom'
              labelTooltip='padding top/bottom'
              value={valueOrFallback<number>(layout.paddingTop, 0)}
              mixed={verticalMixed}
              displayValueOverride={verticalDisplay}
              onChange={(value) => onCommit({ top: value, bottom: value })}
              editBinding={verticalEdit}
              min={0}
              {...FIELD_WITH_END_INPUT}
            />
          )}
        </FieldWithEnd>
        {sides?.bottom}
      </Properties.Stack>
    </div>
  );
}

/**
 * Two sides that differ, formatted exactly as one side is (the field's default
 * precision rounds to whole units). Sides that read the same once formatted
 * show as one value, so float noise never surfaces as a pair.
 */
function pairDisplay(first: number, second: number): string | undefined {
  const a = formatFieldNumber(first, 0);
  const b = formatFieldNumber(second, 0);
  return a === b ? undefined : `${a}, ${b}`;
}
