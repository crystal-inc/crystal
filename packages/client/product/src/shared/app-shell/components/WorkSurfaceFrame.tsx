import type {
  ComponentPropsWithoutRef,
  CSSProperties,
  Ref,
} from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '../metrics';

interface WorkSurfaceFrameProps extends ComponentPropsWithoutRef<'div'> {
  leftInset: number;
  surfaceRef?: Ref<HTMLDivElement>;
  surfaceClassName?: string;
}

type CornerGradientOrigin =
  | 'bottom right'
  | 'bottom left'
  | 'top right'
  | 'top left';

function inverseCornerGradient(origin: CornerGradientOrigin): string {
  return `radial-gradient(circle at ${origin}, transparent ${WORK_SURFACE_CORNER_RADIUS}px, var(--app-shell-bg) ${WORK_SURFACE_CORNER_RADIUS}px)`;
}

const decorationStyle: CSSProperties = {
  position: 'absolute',
  pointerEvents: 'none',
};

const cornerMaskStyle: CSSProperties = {
  ...decorationStyle,
  width: WORK_SURFACE_CORNER_RADIUS,
  height: WORK_SURFACE_CORNER_RADIUS,
};

export function AppShellWorkSurfaceFrame({
  children,
  className,
  leftInset,
  style,
  surfaceClassName,
  surfaceRef,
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
      {leftInset > 0 ? (
        <div
          aria-hidden='true'
          data-work-surface-decoration='gutter-left'
          style={{
            ...decorationStyle,
            top: 0,
            bottom: 0,
            left: 0,
            width: leftInset,
            backgroundColor: 'var(--app-shell-bg)',
          }}
        />
      ) : null}
      <div
        aria-hidden='true'
        data-work-surface-decoration='gutter-right'
        style={{
          ...decorationStyle,
          top: 0,
          right: 0,
          bottom: 0,
          width: WORK_SURFACE_GUTTER,
          backgroundColor: 'var(--app-shell-bg)',
        }}
      />
      <div
        aria-hidden='true'
        data-work-surface-decoration='gutter-bottom'
        style={{
          ...decorationStyle,
          right: 0,
          bottom: 0,
          left: 0,
          height: WORK_SURFACE_GUTTER,
          backgroundColor: 'var(--app-shell-bg)',
        }}
      />

      <div
        aria-hidden='true'
        data-work-surface-decoration='corner-top-left'
        style={{
          ...cornerMaskStyle,
          top: 0,
          left: leftInset,
          backgroundImage: inverseCornerGradient('bottom right'),
        }}
      />
      <div
        aria-hidden='true'
        data-work-surface-decoration='corner-top-right'
        style={{
          ...cornerMaskStyle,
          top: 0,
          right: WORK_SURFACE_GUTTER,
          backgroundImage: inverseCornerGradient('bottom left'),
        }}
      />
      <div
        aria-hidden='true'
        data-work-surface-decoration='corner-bottom-left'
        style={{
          ...cornerMaskStyle,
          bottom: WORK_SURFACE_GUTTER,
          left: leftInset,
          backgroundImage: inverseCornerGradient('top right'),
        }}
      />
      <div
        aria-hidden='true'
        data-work-surface-decoration='corner-bottom-right'
        style={{
          ...cornerMaskStyle,
          right: WORK_SURFACE_GUTTER,
          bottom: WORK_SURFACE_GUTTER,
          backgroundImage: inverseCornerGradient('top left'),
        }}
      />

      <div
        ref={surfaceRef}
        data-work-surface-frame-surface=''
        className={cn(
          'absolute flex min-h-0 min-w-0 overflow-hidden pointer-events-none',
          surfaceClassName,
        )}
        style={{
          position: 'absolute',
          display: 'flex',
          top: 0,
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
    </div>
  );
}
