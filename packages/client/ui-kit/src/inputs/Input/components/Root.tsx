import type { ReactNode } from 'react';
import { FieldTooltip } from '../../../overlays/Tooltip';
import { cn } from '../../../utils/cn';
import { FIELD_SURFACE_CLASS } from '../../fieldSurface';
import { useInputContext } from '../context';

interface RootProps {
  variant?: 'default' | 'inline';
  className?: string;
  children: ReactNode;
  /** Visual name of the idle field, shown on hover. */
  tooltip?: string;
}

export function Root({
  variant = 'default',
  className,
  children,
  tooltip,
}: RootProps) {
  const { state } = useInputContext();

  const field = (
    <div
      className={cn(
        'flex items-center h-control rounded-md px-2 gap-1.5 text-control group transition-colors',
        variant === 'default' && FIELD_SURFACE_CLASS,
        state.scrubbing && 'ring-1 ring-foreground',
        className,
      )}
    >
      {children}
    </div>
  );

  return tooltip ? (
    <FieldTooltip text={tooltip} disabled={state.editing || state.scrubbing}>
      {field}
    </FieldTooltip>
  ) : (
    field
  );
}
