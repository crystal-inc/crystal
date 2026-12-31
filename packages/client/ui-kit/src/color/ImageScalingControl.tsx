import type { ImageScaling } from '@repo/paint';
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '../inputs/SegmentedControl';

const OPTIONS: readonly SegmentedControlOption<ImageScaling>[] = [
  {
    value: 'smooth',
    content: 'Smooth',
    tooltipDescription: 'Blend pixels when enlarged',
  },
  {
    value: 'pixelated',
    content: 'Pixelated',
    tooltipDescription: 'Keep hard pixel edges when enlarged',
  },
];

interface ImageScalingControlProps {
  /** `null` when the edited images differ. */
  value: ImageScaling | null;
  onChange: (scaling: ImageScaling) => void;
  disabled?: boolean;
}

/** How an image is drawn enlarged; the same control for an image layer and an image fill. */
export function ImageScalingControl({
  value,
  onChange,
  disabled = false,
}: ImageScalingControlProps) {
  return (
    <SegmentedControl
      ariaLabel='Image scaling'
      className='w-full'
      value={value}
      // Choosing what is already chosen is no edit.
      onChange={(next) => {
        if (next !== value) onChange(next);
      }}
      options={OPTIONS.map((option) => ({ ...option, disabled }))}
    />
  );
}
