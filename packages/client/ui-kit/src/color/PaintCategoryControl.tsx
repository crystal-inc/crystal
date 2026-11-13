import type { ReactNode } from 'react';
import type { Paint } from '@repo/paint';
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '../inputs/SegmentedControl';
import { Blend, Circle, ImageIcon } from '../icons';
import type { ColorPickerCapabilities } from './types';

export type PaintCategory = 'solid' | 'gradient' | 'image';
/** A paint category, or the caller's extra tab. */
export type PaintCategoryValue = PaintCategory | 'extra';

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
  value: PaintCategoryValue;
  capabilities: ColorPickerCapabilities;
  /** A caller-owned segment after the paint categories. */
  extra?: { readonly title: string; readonly icon: ReactNode };
  onChange: (value: PaintCategoryValue) => void;
  className?: string;
}

export function PaintCategoryControl({
  value,
  capabilities,
  extra,
  onChange,
  className,
}: PaintCategoryControlProps) {
  const available = new Set<PaintCategory>();
  for (const type of capabilities.paintTypes) {
    available.add(
      type === 'solid' ? 'solid' : type === 'image' ? 'image' : 'gradient',
    );
  }
  const options: SegmentedControlOption<PaintCategoryValue>[] = (
    ['solid', 'gradient', 'image'] as const
  )
    .filter((category) => available.has(category))
    .map((category) => ({
      value: category,
      tooltip:
        category === 'solid'
          ? 'Solid'
          : category === 'gradient'
            ? 'Gradient'
            : 'Image',
      content: categoryIcon(category),
    }));
  if (extra) {
    options.push({
      value: 'extra',
      tooltip: extra.title,
      content: (
        <>
          {extra.icon}
          <span className='sr-only'>{extra.title}</span>
        </>
      ),
    });
  }

  if (options.length < 2) return null;
  return (
    <SegmentedControl
      value={value}
      onChange={onChange}
      options={options}
      className={className}
    />
  );
}
