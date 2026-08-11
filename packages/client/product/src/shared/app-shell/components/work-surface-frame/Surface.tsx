import type { CSSProperties, ReactNode, Ref } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  APP_SHELL_FOREGROUND_Z_INDEX,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '../../metrics';

interface WorkSurfaceFrameSurfaceProps {
  children: ReactNode;
  className?: string;
  leftInset: number;
  surfaceRef?: Ref<HTMLDivElement>;
  topInset: number;
}

type WorkSurfaceFrameLayerProps = Pick<
  WorkSurfaceFrameSurfaceProps,
  'leftInset' | 'topInset'
>;

interface WorkSurfaceFrameShadowProps extends WorkSurfaceFrameLayerProps {
  inset: boolean;
}

function frameBounds({
  leftInset,
  topInset,
}: WorkSurfaceFrameLayerProps): CSSProperties {
  return {
    position: 'absolute',
    top: topInset,
    left: leftInset,
    right: WORK_SURFACE_GUTTER,
    bottom: WORK_SURFACE_GUTTER,
    borderRadius: WORK_SURFACE_CORNER_RADIUS,
  };
}

export function WorkSurfaceFrameShadow({
  inset,
  ...bounds
}: WorkSurfaceFrameShadowProps) {
  return (
    <div
      aria-hidden='true'
      data-work-surface-frame-shadow=''
      style={{
        ...frameBounds(bounds),
        boxShadow: inset
          ? 'var(--app-work-surface-inset-shadow)'
          : 'var(--app-surface-shadow)',
        pointerEvents: 'none',
        zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
      }}
    />
  );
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
        ...frameBounds({ leftInset, topInset }),
        display: 'flex',
        minWidth: 0,
        minHeight: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
      }}
    >
      {children}
    </div>
  );
}
