import type { Paint } from '@repo/paint';
import { SegmentedControl } from '../inputs/SegmentedControl';
import { Blend, Circle, ImageIcon } from '../icons';
import type { ColorPickerCapabilities } from './types';

export type PaintCategory = 'solid' | 'gradient' | 'image';

export function paintCategory(paint: Paint): PaintCategory {
  if (paint.type === 'solid') return 'solid';
  if (paint.type === 'image') return 'image';
  return 'gradient';
}

function categoryIcon(category: PaintCategory) {
  const Icon =
    category === 'solid' ? Circle : category === 'gradient' ? Blend : ImageIcon;
  const label =
    category === 'solid' ? 'Solid' : category === 'gradient' ? 'Gradient' : 'Image';
  return (
    <>
      <Icon aria-hidden size={16} />
      <span className='sr-only'>{label}</span>
    </>
  );
}

interface PaintCategoryControlProps {
  value: PaintCategory;
  capabilities: ColorPickerCapabilities;
  onChange: (category: PaintCategory) => void;
}

export function PaintCategoryControl({
  value,
  capabilities,
  onChange,
}: PaintCategoryControlProps) {
  const available = new Set<PaintCategory>();
  for (const type of capabilities.paintTypes) {
    available.add(
      type === 'solid' ? 'solid' : type === 'image' ? 'image' : 'gradient',
    );
  }
  const options = (['solid', 'gradient', 'image'] as const)
    .filter((category) => available.has(category))
    .map((category) => ({
      value: category,
      title:
        category === 'solid'
          ? 'Solid'
          : category === 'gradient'
            ? 'Gradient'
            : 'Image',
      content: categoryIcon(category),
    }));

  if (options.length < 2) return null;
  return (
    <SegmentedControl value={value} onChange={onChange} options={options} />
  );
}
