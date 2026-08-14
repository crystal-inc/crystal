import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { AppShellRightPanelAside } from './RightPanelAside';

type AppShellRightOverlayProps = Omit<
  ComponentPropsWithoutRef<'aside'>,
  'children'
> & { children: ReactNode };

/** A right panel that floats above the work surface. */
export function AppShellRightOverlay(props: AppShellRightOverlayProps) {
  return <AppShellRightPanelAside placement='overlay' {...props} />;
}
