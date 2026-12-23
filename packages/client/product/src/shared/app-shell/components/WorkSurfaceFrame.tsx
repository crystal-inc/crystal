import type { ComponentPropsWithoutRef, ReactNode, Ref } from 'react';
import { motion, type MotionValue } from 'framer-motion';
import { cn } from '@repo/ui-kit/utils/cn';
import { WorkSurfaceDecorations } from './work-surface-frame/Decorations';
import {
  WorkSurfaceFrameOutline,
  WorkSurfaceFrameSurface,
} from './work-surface-frame/Surface';

/** Distances from each edge of the frame's surface, in CSS px. */
export interface WorkSurfaceContentInset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface WorkSurfaceFrameProps extends ComponentPropsWithoutRef<'div'> {
  /**
   * The box the frame's CONTENT is laid out in, as insets from the surface.
   * Absent, content fills the surface. Present (a frame with a `header`),
   * every overlay rendered inside it measures its margins from that box. The
   * surface itself (and `surfaceRef`'s measurement) stays the whole frame.
   */
  contentInset?: WorkSurfaceContentInset | null;
  /**
   * An opaque row along the top of the work area (the editor's page header),
   * in the room `contentInset.top` leaves it.
   */
  header?: ReactNode;
  leftInset: number;
  surfaceRef?: Ref<HTMLDivElement>;
  surfaceClassName?: string;
  topInset?: number;
  /**
   * Opaque columns that share the frame with the canvases, along its left edge
   * (the editor's chat) and its right one (its Tokens). The frame's outline and
   * corners wrap them all; the work area the canvas is laid out in, and
   * `surfaceRef` measures, is what lies between them.
   */
  leading?: ReactNode;
  leadingWidth?: number | MotionValue<number>;
  trailing?: ReactNode;
  trailingWidth?: number | MotionValue<number>;
}

const holdsColumn = (
  column: ReactNode,
  width: number | MotionValue<number>,
): boolean => column != null && (typeof width !== 'number' || width > 0);

export function AppShellWorkSurfaceFrame({
  children,
  className,
  contentInset,
  header,
  leading,
  leadingWidth = 0,
  leftInset,
  style,
  surfaceClassName,
  surfaceRef,
  topInset = 0,
  trailing,
  trailingWidth = 0,
  ...props
}: WorkSurfaceFrameProps) {
  const inset = contentInset ? (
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
  const content = (
    <>
      {inset}
      {header}
    </>
  );
  // Keep the measured canvas element stable throughout an animated reveal.
  const split =
    holdsColumn(leading, leadingWidth) || holdsColumn(trailing, trailingWidth);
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
      <WorkSurfaceFrameOutline leftInset={leftInset} topInset={topInset} />
      <WorkSurfaceFrameSurface
        className={surfaceClassName}
        leftInset={leftInset}
        surfaceRef={split ? undefined : surfaceRef}
        topInset={topInset}
      >
        {split ? (
          <>
            <motion.div
              data-work-surface-leading=''
              className='pointer-events-auto absolute inset-y-0 left-0 flex min-h-0'
              style={{ width: leadingWidth }}
            >
              {leading}
            </motion.div>
            <motion.div
              data-work-surface-work-area=''
              style={{
                position: 'absolute',
                top: 0,
                left: leadingWidth,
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
