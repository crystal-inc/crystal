import type { ComponentPropsWithoutRef, Ref } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  APP_SHELL_FOREGROUND_Z_INDEX,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '../metrics';
import { WorkSurfaceDecorations } from './work-surface-frame/Decorations';
import {
  WorkSurfaceFrameShadow,
  WorkSurfaceFrameSurface,
} from './work-surface-frame/Surface';
import type { WorkSurfaceTopExtension } from './work-surface-frame/contour';

interface WorkSurfaceFrameProps extends ComponentPropsWithoutRef<'div'> {
  frameRef?: Ref<HTMLDivElement>;
  leftInset: number;
  shadow?: 'outset' | 'inset';
  surfaceRef?: Ref<HTMLDivElement>;
  surfaceClassName?: string;
  topExtension?: WorkSurfaceTopExtension | null;
  topExtensionColor?: string;
  topInset?: number;
}

export function AppShellWorkSurfaceFrame({
  children,
  className,
  frameRef,
  leftInset,
  shadow = 'outset',
  style,
  surfaceClassName,
  surfaceRef,
  topExtension,
  topExtensionColor,
  topInset = 0,
  ...props
}: WorkSurfaceFrameProps) {
  return (
    <div
      ref={frameRef}
      {...props}
      data-work-surface-frame=''
      className={cn(
        'relative flex min-h-0 min-w-0 flex-1 pointer-events-none',
        className,
      )}
      style={{ ...style, pointerEvents: 'none' }}
    >
      <WorkSurfaceDecorations leftInset={leftInset} topInset={topInset} />
      {topExtension && topExtensionColor ? (
        <div
          aria-hidden='true'
          data-work-surface-frame-top-seam=''
          style={{
            position: 'absolute',
            top: topInset - 1,
            right: WORK_SURFACE_GUTTER + WORK_SURFACE_CORNER_RADIUS,
            left: leftInset + WORK_SURFACE_CORNER_RADIUS,
            height: 2,
            backgroundColor: topExtensionColor,
            pointerEvents: 'none',
            zIndex: APP_SHELL_FOREGROUND_Z_INDEX - 1,
          }}
        />
      ) : null}
      <WorkSurfaceFrameShadow
        inset={shadow === 'inset'}
        leftInset={leftInset}
        topExtension={topExtension}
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
