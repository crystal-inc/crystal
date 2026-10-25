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

interface WorkSurfaceFrameShadowProps extends WorkSurfaceFrameLayerProps {
  inset: boolean;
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
 * The frame's edge: its `box-shadow`, outset or inset. A frame connected to a
 * tab is the white card the tab rises from — it reads against the shell by
 * tone, and its edge is the hairline `ContourStroke` along the card-and-tab
 * outline, which no `box-shadow` could follow.
 */
export function WorkSurfaceFrameShadow({
  inset,
  topExtension,
  ...bounds
}: WorkSurfaceFrameShadowProps) {
  if (inset && topExtension) {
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
