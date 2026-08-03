import type { ReactNode, Ref } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { WORK_SURFACE_CORNER_RADIUS, WORK_SURFACE_GUTTER } from '../../metrics';

interface WorkSurfaceFrameSurfaceProps {
  children: ReactNode;
  className?: string;
  leftInset: number;
  surfaceRef?: Ref<HTMLDivElement>;
  topInset: number;
}

export function WorkSurfaceFrameSurface({
  children,
  className,
  leftInset,
  surfaceRef,
  topInset,
}: WorkSurfaceFrameSurfaceProps) {
  return (
    <div
      ref={surfaceRef}
      data-work-surface-frame-surface=''
      className={cn(
        'absolute flex min-h-0 min-w-0 overflow-hidden pointer-events-none',
        className,
      )}
      style={{
        position: 'absolute',
        display: 'flex',
        top: topInset,
        left: leftInset,
        right: WORK_SURFACE_GUTTER,
        bottom: WORK_SURFACE_GUTTER,
        minWidth: 0,
        minHeight: 0,
        overflow: 'hidden',
        borderRadius: WORK_SURFACE_CORNER_RADIUS,
        boxShadow: 'var(--app-surface-shadow)',
        pointerEvents: 'none',
      }}
    >
      {children}
    </div>
  );
}
