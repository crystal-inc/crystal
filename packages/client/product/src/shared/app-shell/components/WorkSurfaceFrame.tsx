import type { ComponentPropsWithoutRef, ReactNode, Ref } from 'react';
import { motion, type MotionValue } from 'framer-motion';
import { cn } from '@repo/ui-kit/utils/cn';
import { WORK_SURFACE_CORNER_RADIUS } from '../metrics';
import { WorkSurfaceDecorations } from './work-surface-frame/Decorations';
import {
  WorkSurfaceFrameShadow,
  WorkSurfaceFrameSurface,
  type WorkSurfaceShadow,
} from './work-surface-frame/Surface';
import type { WorkSurfaceTopExtension } from './work-surface-frame/contour';

/** Distances from each edge of the frame's surface, in CSS px. */
export interface WorkSurfaceContentInset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface WorkSurfaceFrameProps extends ComponentPropsWithoutRef<'div'> {
  /**
   * The frame's outer corner radius. Defaults to the standard work-surface
   * radius; a frame holding nested panes widens it so the panes' corners and
   * its own share a centre.
   */
  cornerRadius?: number;
  /**
   * The box the frame's CONTENT is laid out in, as insets from the surface.
   * Absent, content fills the surface. Present — a frame holding nested panes
   * — every overlay rendered inside it measures its margins from that box, so
   * it keeps exactly the margins it has from the frame when there is no split.
   * The surface itself (and `surfaceRef`'s measurement) stays the whole frame.
   */
  contentInset?: WorkSurfaceContentInset | null;
  frameRef?: Ref<HTMLDivElement>;
  leftInset: number;
  /**
   * `none` is for a frame whose content casts its own shadows — a split
   * surface, whose panes shade the tray around them. An inset frame shadow
   * there would darken the tray's narrow margins from the other side.
   * `contour` keeps the tab's outer shadow style when the frame stands alone.
   */
  shadow?: WorkSurfaceShadow | 'none';
  surfaceRef?: Ref<HTMLDivElement>;
  surfaceClassName?: string;
  topExtension?: WorkSurfaceTopExtension | null;
  topInset?: number;
  /**
   * An opaque column that shares the frame with the canvases, along its right
   * edge (the editor's chat). The frame's contour, corners and shadow wrap
   * both; the work area the panes are laid out in — and `surfaceRef` measures
   * — stops where the column begins.
   */
  trailing?: ReactNode;
  trailingWidth?: number | MotionValue<number>;
}

export function AppShellWorkSurfaceFrame({
  children,
  className,
  contentInset,
  cornerRadius = WORK_SURFACE_CORNER_RADIUS,
  frameRef,
  leftInset,
  shadow = 'outset',
  style,
  surfaceClassName,
  surfaceRef,
  topExtension,
  topInset = 0,
  trailing,
  trailingWidth = 0,
  ...props
}: WorkSurfaceFrameProps) {
  const content = contentInset ? (
    <div
      data-work-surface-content=''
      style={{
        position: 'absolute',
        ...contentInset,
        display: 'flex',
        minWidth: 0,
        minHeight: 0,
        pointerEvents: 'none',
      }}
    >
      {children}
    </div>
  ) : (
    children
  );
  // Keep the measured canvas element stable throughout an animated reveal.
  const split =
    trailing != null &&
    (typeof trailingWidth !== 'number' || trailingWidth > 0);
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
      <WorkSurfaceDecorations
        cornerRadius={cornerRadius}
        leftInset={leftInset}
        topInset={topInset}
      />
      {shadow === 'none' ? null : (
        <WorkSurfaceFrameShadow
          cornerRadius={cornerRadius}
          shadow={shadow}
          leftInset={leftInset}
          topExtension={topExtension}
          topInset={topInset}
        />
      )}
      <WorkSurfaceFrameSurface
        className={surfaceClassName}
        cornerRadius={cornerRadius}
        leftInset={leftInset}
        surfaceRef={split ? undefined : surfaceRef}
        topInset={topInset}
      >
        {split ? (
          <>
            <motion.div
              data-work-surface-work-area=''
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                bottom: 0,
                right: trailingWidth,
                pointerEvents: 'none',
              }}
            >
              {/* A DOM ref must reconnect when its observer's ownership changes;
                  Motion intentionally keeps its own ref callback stable. */}
              <div ref={surfaceRef} className='absolute inset-0'>
                {content}
              </div>
            </motion.div>
            <motion.div
              data-work-surface-trailing=''
              className='pointer-events-auto absolute inset-y-0 right-0 flex min-h-0'
              style={{ width: trailingWidth }}
            >
              {trailing}
            </motion.div>
          </>
        ) : (
          content
        )}
      </WorkSurfaceFrameSurface>
    </div>
  );
}
