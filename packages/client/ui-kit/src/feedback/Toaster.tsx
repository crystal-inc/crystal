import type { CSSProperties } from 'react';
import { Toaster as SonnerToaster } from 'sonner';
import type { ToastPlacement } from './notify';

const placements = [
  {
    position: 'bottom-center',
    style: {
      left: '50%',
      right: 'auto',
      transform: 'translateX(-50%)',
      width: 'calc(100vw - 2rem)',
      maxWidth: 384,
      zIndex: 120,
    },
  },
  {
    position: 'bottom-right',
    style: {
      left: 'auto',
      right: 16,
      width: 280,
      maxWidth: 'calc(100vw - 2rem)',
      zIndex: 120,
    },
  },
] satisfies { position: ToastPlacement; style: CSSProperties }[];

/** Mount once at each app root, including unauthenticated screens. */
export function Toaster(): React.JSX.Element {
  return (
    <>
      {placements.map(({ position, style }) => (
        <SonnerToaster
          key={position}
          id={position}
          position={position}
          className='pointer-events-none'
          style={{ fontFamily: 'inherit', ...style }}
          offset={16}
          mobileOffset={16}
          gap={8}
          expand
          visibleToasts={Infinity}
          swipeDirections={[]}
        />
      ))}
    </>
  );
}

export { notify } from './notify';
export type {
  ToastOptions,
  ToastHandle,
  ToastButton,
  ToastPlacement,
} from './notify';
