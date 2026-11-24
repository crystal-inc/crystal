import type { CSSProperties } from 'react';
import { Toaster as SonnerToaster, type ToasterProps } from 'sonner';
import { useMountEffect } from '@repo/shared/react';
import { registerCanvasToaster } from './notify';

const shared: ToasterProps = {
  className: 'pointer-events-none',
  offset: 16,
  mobileOffset: 16,
  gap: 8,
  expand: true,
  visibleToasts: Infinity,
  swipeDirections: [],
};

const APP_STYLE: CSSProperties = {
  left: 'auto',
  right: 16,
  width: 280,
  maxWidth: 'calc(100vw - 2rem)',
  zIndex: 120,
};

/** The app's notifications, in the bottom-right corner. Mount once at each app root. */
export function Toaster(): React.JSX.Element {
  return (
    <SonnerToaster
      {...shared}
      id='app'
      position='bottom-right'
      style={{ fontFamily: 'inherit', ...APP_STYLE }}
    />
  );
}

const CANVAS_STYLE: CSSProperties = {
  position: 'absolute',
  left: '50%',
  right: 'auto',
  transform: 'translateX(-50%)',
  width: 'calc(100% - 2rem)',
  maxWidth: 384,
  zIndex: 120,
};

/**
 * Notifications about the canvas, at the top centre of the element it is
 * mounted in (which must be positioned). While none is mounted, a canvas
 * notification shows in the app corner instead.
 */
export function CanvasToaster(): React.JSX.Element {
  useMountEffect(() => registerCanvasToaster());
  return (
    <SonnerToaster
      {...shared}
      id='canvas'
      position='top-center'
      style={{ fontFamily: 'inherit', ...CANVAS_STYLE }}
    />
  );
}
