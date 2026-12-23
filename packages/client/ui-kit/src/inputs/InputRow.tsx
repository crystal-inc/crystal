import { type JSX } from 'react';
import { FieldTooltip } from '../overlays/Tooltip';
import { cn } from '../utils/cn';
import { FIELD_SURFACE_CLASS } from './fieldSurface';

interface InputRowProps {
  children: React.ReactNode;
  className?: string;
  tooltip?: string;
}

/**
 * Standard row container for panel inputs.
 * Provides consistent height, padding, background, and border radius.
 */
export function InputRow({
  children,
  className,
  tooltip,
}: InputRowProps): JSX.Element {
  const row = (
    <div
      data-field=''
      className={cn(
        'flex items-center gap-1.5 h-control rounded-md px-2 text-control transition-colors',
        FIELD_SURFACE_CLASS,
        className,
      )}
    >
      {children}
    </div>
  );
  return tooltip ? <FieldTooltip text={tooltip}>{row}</FieldTooltip> : row;
}
