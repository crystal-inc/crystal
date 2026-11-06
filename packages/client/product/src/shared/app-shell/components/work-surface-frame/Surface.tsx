import type { CSSProperties, ReactNode, Ref } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  APP_SHELL_FOREGROUND_Z_INDEX,
  WORK_SURFACE_GUTTER,
} from '../../metrics';
import type { WorkSurfaceTopExtension } from './contour';
import { ContourStroke } from './ContourStroke';

interface WorkSurfaceFrameSurfaceProps {
  children: ReactNode;
  cornerRadius: number;
  className?: string;
  leftInset: number;
  surfaceRef?: Ref<HTMLDivElement>;
  topInset: number;
}

type WorkSurfaceFrameLayerProps = Pick<
  WorkSurfaceFrameSurfaceProps,
  'cornerRadius' | 'leftInset' | 'topInset'
>;

const frameShadows = {
  outset: 'var(--app-surface-shadow)',
  inset: 'var(--app-work-surface-inset-shadow)',
  contour: 'var(--app-contour-shadow)',
};

export type WorkSurfaceShadow = keyof typeof frameShadows;

interface WorkSurfaceFrameShadowProps extends WorkSurfaceFrameLayerProps {
  shadow: WorkSurfaceShadow;
  topExtension?: WorkSurfaceTopExtension | null;
}

function frameBounds({
  cornerRadius,
  leftInset,
  topInset,
}: WorkSurfaceFrameLayerProps): CSSProperties {
  return {
    position: 'absolute',
    top: topInset,
    left: leftInset,
    right: WORK_SURFACE_GUTTER,
    bottom: WORK_SURFACE_GUTTER,
    borderRadius: cornerRadius,
  };
}

/**
 * The frame uses a box shadow for its plain outline. A connected tab needs
 * the SVG contour to trace the shape shared by the tab and the frame.
 */
export function WorkSurfaceFrameShadow({
  shadow,
  topExtension,
  ...bounds
}: WorkSurfaceFrameShadowProps) {
  if (shadow !== 'outset' && topExtension) {
    return (
      <ContourStroke
        extension={topExtension}
        cornerRadius={bounds.cornerRadius}
        leftInset={bounds.leftInset}
        topInset={bounds.topInset}
      />
    );
  }

  return (
    <div
      aria-hidden='true'
      data-work-surface-frame-shadow=''
      style={{
        ...frameBounds(bounds),
        boxShadow: frameShadows[shadow],
        pointerEvents: 'none',
        zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
      }}
    />
  );
}

export function WorkSurfaceFrameSurface({
  children,
  className,
  cornerRadius,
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
        ...frameBounds({ cornerRadius, leftInset, topInset }),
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
