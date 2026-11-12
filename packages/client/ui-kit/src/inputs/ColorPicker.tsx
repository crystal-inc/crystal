import { type JSX } from 'react';
import { cn } from '../utils/cn';

interface ColorPickerProps {
  colors: string[];
  value: string;
  onChange: (color: string) => void;
  className?: string;
}

export function ColorPicker({
  colors,
  value,
  onChange,
  className,
}: ColorPickerProps): JSX.Element {
  return (
    <div className={cn('flex items-center gap-1.5', className)}>
      {colors.map((color) => (
        <Tooltip key={color} label={color}>
          <button
            type='button'
            onClick={() => onChange(color)}
            className={cn(
              'w-6 h-6 rounded-full cursor-pointer border border-border transition-shadow',
              value === color &&
                'ring-2 ring-foreground ring-offset-1 ring-offset-surface-elevated',
            )}
            style={{ backgroundColor: color }}
          />
        </Tooltip>
      ))}
    </div>
  );
}
import { Tooltip } from '../overlays/Tooltip';
