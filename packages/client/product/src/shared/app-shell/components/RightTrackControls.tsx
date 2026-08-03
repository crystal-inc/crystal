import type { ComponentPropsWithoutRef } from 'react';
import { AppShellRightControls } from './RightControls';
import { RIGHT_TRACK_CONTROLS_TOP, RIGHT_TRACK_PANEL_OFFSET } from '../metrics';

type RightTrackControlsProps = Omit<
  ComponentPropsWithoutRef<typeof AppShellRightControls>,
  'offset' | 'style' | 'topOffset'
>;

export function AppShellRightTrackControls(props: RightTrackControlsProps) {
  return (
    <AppShellRightControls
      {...props}
      offset={RIGHT_TRACK_PANEL_OFFSET}
      topOffset={RIGHT_TRACK_CONTROLS_TOP}
    />
  );
}
