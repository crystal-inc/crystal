import { AlignLeft, AlignCenter, AlignRight } from 'lucide-react';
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

/** Renders horizontal and vertical text alignment toggle buttons. */
export function TextAlignButtons({
  textAlign,
  verticalAlign,
  onTextAlignChange,
  onVerticalAlignChange,
}: {
  textAlign: TextFieldValue<HAlign>;
  verticalAlign: VAlign;
  onTextAlignChange: (value: HAlign) => void;
  onVerticalAlignChange: (value: VAlign) => void;
}) {
  return (
    <div className="flex gap-2 pt-1">
      <div className="flex gap-0.5">
        {TEXT_ALIGN.map(({ value, icon }) => (
          <IconButton
            key={value}
            icon={icon}
            size={14}
            onClick={() => onTextAlignChange(value)}
            active={textAlign !== MIXED && textAlign === value}
            className={`!w-7 !h-7 !rounded ${
              textAlign !== MIXED && textAlign === value ? '' : '!text-foreground-muted hover:!text-foreground'
            }`}
          />
        ))}
      </div>
      <div className="flex gap-0.5">
        {VERTICAL_ALIGN.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => onVerticalAlignChange(value)}
            className={`h-7 px-1.5 flex items-center justify-center rounded text-[10px] cursor-pointer transition-colors ${
              verticalAlign === value ? 'bg-primary/10 text-primary' : 'text-foreground-muted hover:text-foreground'
            }`}
            style={verticalAlign !== value ? { background: 'var(--panel-input-bg)' } : undefined}
          >
            {value.charAt(0).toUpperCase()}
          </button>
        ))}
      </div>
    </div>
  );
}
