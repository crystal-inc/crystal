import { AlignLeft, AlignCenter, AlignRight } from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import type { TextFieldValue } from '../hooks/useText';
import { MIXED } from '@/features/editor/core/utils/mixed';

type HAlign = 'left' | 'center' | 'right';
type VAlign = 'top' | 'middle' | 'bottom';

const TEXT_ALIGN: { value: HAlign; icon: typeof AlignLeft }[] = [
  { value: 'left', icon: AlignLeft },
  { value: 'center', icon: AlignCenter },
  { value: 'right', icon: AlignRight },
];

const VERTICAL_ALIGN: VAlign[] = ['top', 'middle', 'bottom'];

/** Renders horizontal and vertical text alignment toggle buttons. Both
 *  alignments are `WithMixed` — multi-selection (or within-node MIXED) shows
 *  no active button. */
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
    <div className='flex gap-2 pt-1'>
      <div className='flex gap-0.5'>
        {TEXT_ALIGN.map(({ value, icon }) => (
          <IconButton
            key={value}
            icon={icon}
            size={14}
            ariaLabel={`Horizontal alignment: ${value}`}
            ariaPressed={textAlign !== MIXED && textAlign === value}
            value={
              textAlign !== MIXED && textAlign === value
                ? 'selected'
                : 'not-selected'
            }
            onClick={() => onTextAlignChange(value)}
            active={textAlign !== MIXED && textAlign === value}
            className={`!w-7 !h-7 !rounded-md ${
              textAlign !== MIXED && textAlign === value
                ? ''
                : '!text-foreground-muted hover:!text-foreground'
            }`}
          />
        ))}
      </div>
      <div className='flex gap-0.5'>
        {VERTICAL_ALIGN.map((value) => {
          const isActive = verticalAlign !== MIXED && verticalAlign === value;
          return (
            <button
              key={value}
              type='button'
              aria-label={`Vertical alignment: ${value}`}
              aria-pressed={isActive}
              value={isActive ? 'selected' : 'not-selected'}
              onClick={() => onVerticalAlignChange(value)}
              className={`h-7 px-1.5 flex items-center justify-center rounded-md text-caption cursor-pointer transition-colors ${
                isActive
                  ? 'bg-primary/10 text-primary'
                  : 'text-foreground-muted hover:text-foreground'
              }`}
              style={
                !isActive ? { background: 'var(--panel-input-bg)' } : undefined
              }
            >
              {value.charAt(0).toUpperCase()}
            </button>
          );
        })}
      </div>
    </div>
  );
}
