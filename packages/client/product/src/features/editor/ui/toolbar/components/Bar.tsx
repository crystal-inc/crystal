import { Children, type CSSProperties, type ReactNode } from 'react';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Pill } from '@repo/ui-kit/containers/Pill';
import { cn } from '@repo/ui-kit/utils/cn';
import { useToolbarContext } from '../context/ToolbarContext';
import {
  TOOLBAR_SURFACE_PADDING_CLASS_NAME,
  TOOLBAR_SURFACE_RADIUS,
} from '../metrics';

interface ToolbarBarProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  glass?: boolean;
}

/** Toolbar container that uses the floating surface only for default-horizontal layout.
 *  When there's exactly ONE child, padding is dropped so the child's active
 *  state can fill the edge-to-edge legacy pill. */
export function ToolbarBar({
  children,
  className,
  style,
  glass = true,
}: ToolbarBarProps) {
  const { state } = useToolbarContext();
  const direction =
    state.orientation === 'horizontal' ? 'flex-row' : 'flex-col';
  const isSolo = Children.count(children) === 1;
  const isCompact = state.variant === 'compact';
  const isUnifiedHorizontal =
    state.orientation === 'horizontal' && state.variant === 'default';
  const layoutClassName = cn(
    direction,
    isSolo ? '!p-0' : isCompact ? '!p-0.5' : undefined,
    'transition-[padding] duration-300',
    className,
  );

  if (!glass) {
    return (
      <div
        className={cn('flex items-center rounded-full p-1', layoutClassName)}
        style={style}
      >
        {children}
      </div>
    );
  }

  if (isUnifiedHorizontal) {
    return (
      <FloatingContainer
        radius={TOOLBAR_SURFACE_RADIUS}
        className={cn(
          'flex h-11 items-center',
          TOOLBAR_SURFACE_PADDING_CLASS_NAME,
          layoutClassName,
        )}
        style={{ boxShadow: 'var(--floating-panel-shadow)', ...style }}
      >
        {children}
      </FloatingContainer>
    );
  }

  return (
    <Pill className={layoutClassName} style={style}>
      {children}
    </Pill>
  );
}
