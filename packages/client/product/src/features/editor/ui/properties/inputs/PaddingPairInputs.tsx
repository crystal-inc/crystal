import type { FlexLayout } from '@repo/engine/layout';
import { PaddingHorizontalIcon, PaddingVerticalIcon } from '@repo/ui-kit/icons';
import {
  isMixed,
  valueOrFallback,
  type WithMixed,
} from '@/features/editor/core/utils/mixed';
import { formatFieldNumber } from '@/features/editor/core/values/resolve/format';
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
}

export function PaddingPairInputs({
  layout,
  onCommit,
  horizontalEdit,
  verticalEdit,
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

  return (
    <div className='grid min-w-0 grid-cols-2 gap-1.5'>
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
      <PropertyInput
        label={<PaddingVerticalIcon />}
        ariaLabel='Padding top and bottom'
        labelTooltip='padding top/bottom'
        value={valueOrFallback<number>(layout.paddingTop, 0)}
        mixed={verticalMixed}
        displayValueOverride={verticalDisplay}
        onChange={(value) => onCommit({ top: value, bottom: value })}
        editBinding={verticalEdit}
        min={0}
      />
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
