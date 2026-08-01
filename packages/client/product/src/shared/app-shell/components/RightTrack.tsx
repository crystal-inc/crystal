import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { AppShellRightPanelAside } from './RightPanelAside';

type AppShellRightTrackProps = Omit<
  ComponentPropsWithoutRef<'aside'>,
  'children'
> & { children: ReactNode };

/** A right panel that takes width from the work surface. */
export function AppShellRightTrack(props: AppShellRightTrackProps) {
  return <AppShellRightPanelAside placement='track' {...props} />;
}
