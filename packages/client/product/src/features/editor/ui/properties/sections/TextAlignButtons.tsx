import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
} from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import type { TextFieldValue } from '../hooks/useText';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { Properties } from '../index';

type HAlign = 'left' | 'center' | 'right';
type VAlign = 'top' | 'middle' | 'bottom';

const TEXT_ALIGN: { value: HAlign; Icon: typeof AlignLeft }[] = [
  { value: 'left', Icon: AlignLeft },
  { value: 'center', Icon: AlignCenter },
  { value: 'right', Icon: AlignRight },
];

const VERTICAL_ALIGN: { value: VAlign; Icon: typeof AlignLeft }[] = [
  { value: 'top', Icon: AlignStartHorizontal },
  { value: 'middle', Icon: AlignCenterHorizontal },
  { value: 'bottom', Icon: AlignEndHorizontal },
];

/** Renders horizontal and vertical text alignment as two segmented controls,
 *  side by side in the section's two equal columns. Both alignments are
 *  `WithMixed` — multi-selection (or within-node MIXED) selects no segment. */
export function TextAlignButtons({
  textAlign,
  verticalAlign,
  onTextAlignChange,
  onVerticalAlignChange,
}: {
  textAlign: TextFieldValue<HAlign>;
  verticalAlign: TextFieldValue<VAlign>;
  onTextAlignChange: (value: HAlign) => void;
  onVerticalAlignChange: (value: VAlign) => void;
}) {
  return (
    <Properties.Grid className='gap-1.5'>
      <SegmentedControl<HAlign>
        ariaLabel='Horizontal alignment'
        value={textAlign === MIXED ? null : textAlign}
        onChange={onTextAlignChange}
        options={TEXT_ALIGN.map(({ value, Icon }) => ({
          value,
          tooltip: `Align ${value}`,
          ariaLabel: `Horizontal alignment: ${value}`,
          content: <Icon size={14} />,
        }))}
      />
      <SegmentedControl<VAlign>
        ariaLabel='Vertical alignment'
        value={verticalAlign === MIXED ? null : verticalAlign}
        onChange={onVerticalAlignChange}
        options={VERTICAL_ALIGN.map(({ value, Icon }) => ({
          value,
          tooltip: `Align ${value}`,
          ariaLabel: `Vertical alignment: ${value}`,
          content: <Icon size={14} />,
        }))}
      />
    </Properties.Grid>
  );
}
