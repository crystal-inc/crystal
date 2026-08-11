import type { ComponentPropsWithoutRef, Ref } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { WorkSurfaceDecorations } from './work-surface-frame/Decorations';
import {
  WorkSurfaceFrameShadow,
  WorkSurfaceFrameSurface,
} from './work-surface-frame/Surface';

interface WorkSurfaceFrameProps extends ComponentPropsWithoutRef<'div'> {
  leftInset: number;
  shadow?: 'outset' | 'inset';
  surfaceRef?: Ref<HTMLDivElement>;
  surfaceClassName?: string;
  topInset?: number;
}

export function AppShellWorkSurfaceFrame({
  children,
  className,
  leftInset,
  shadow = 'outset',
  style,
  surfaceClassName,
  surfaceRef,
  topInset = 0,
  ...props
}: WorkSurfaceFrameProps) {
  return (
    <div
      {...props}
      data-work-surface-frame=''
      className={cn(
        'relative flex min-h-0 min-w-0 flex-1 pointer-events-none',
        className,
      )}
      style={{ ...style, pointerEvents: 'none' }}
    >
      <WorkSurfaceDecorations leftInset={leftInset} topInset={topInset} />
      <WorkSurfaceFrameShadow
        inset={shadow === 'inset'}
        leftInset={leftInset}
        topInset={topInset}
      />
      <WorkSurfaceFrameSurface
        className={surfaceClassName}
        leftInset={leftInset}
        surfaceRef={surfaceRef}
        topInset={topInset}
      >
        {children}
      </WorkSurfaceFrameSurface>
    </div>
  );
}
