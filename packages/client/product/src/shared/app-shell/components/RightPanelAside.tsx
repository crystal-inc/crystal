import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAppShellContext } from '../context/AppShellContext';
import { usePanelContext } from '@/shared/panel';

/**
 * How the right panel relates to the work surface.
 *
 * `track` takes width from it — the surface narrows as the panel opens, which
 * is what a document-list layout wants. `overlay` floats above it, so the
 * canvas keeps its full size and the panel covers part of it.
 *
 * Everything else — the landmark, the collapse behaviour, the geometry read
 * from the panel controller — is identical, which is why one component serves
 * both.
 */
export type RightPanelPlacement = 'track' | 'overlay';

interface AppShellRightPanelAsideProps extends Omit<
  ComponentPropsWithoutRef<'aside'>,
  'children'
> {
  placement: RightPanelPlacement;
  children: ReactNode;
}

export function AppShellRightPanelAside({
  placement,
  children,
  className,
  style,
  'aria-label': ariaLabel = placement === 'track'
    ? 'Right panel'
    : 'Right overlay',
  ...props
}: AppShellRightPanelAsideProps) {
  const {
    state: { rightCollapsed },
  } = useAppShellContext();
  const {
    state: { size: width, offset, topOffset },
  } = usePanelContext();

  const inset = {
    top: topOffset,
    right: offset,
    bottom: offset,
    width,
  } as const;

  return (
    <aside
      {...props}
      aria-label={ariaLabel}
      aria-hidden={rightCollapsed}
      className={cn(
        placement === 'track'
          ? 'relative min-h-0 shrink-0 overflow-hidden'
          : 'z-40 min-h-0 overflow-visible',
        className,
      )}
      style={
        placement === 'track'
          ? { ...style, width: rightCollapsed ? 0 : width + offset }
          : {
              ...style,
              position: 'absolute',
              ...inset,
              width: rightCollapsed ? 0 : width,
            }
      }
    >
      {rightCollapsed ? null : placement === 'track' ? (
        // A track reserves its own width, so its content is positioned inside
        // that reservation rather than against the surface.
        <div className='absolute' style={inset}>
          {children}
        </div>
      ) : (
        children
      )}
    </aside>
  );
}
