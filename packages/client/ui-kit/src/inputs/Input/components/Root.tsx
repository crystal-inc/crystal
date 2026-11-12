import type { ReactNode } from 'react';
import { FieldTooltip } from '../../../overlays/Tooltip';
import { cn } from '../../../utils/cn';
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
        'flex items-center h-control rounded-md px-2 gap-1 text-control group transition-colors',
        state.scrubbing && 'ring-1 ring-foreground',
        className,
      )}
      style={
        variant === 'default'
          ? { background: 'var(--panel-input-bg)' }
          : undefined
      }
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
