import { AppShellProvider } from './components/Provider';
import { AppShellFrame } from './components/Frame';
import { AppShellLeftPanel } from './components/LeftPanel';
import { LeftPanelTitlebar } from './components/LeftPanelTitlebar';
import { CollapsedTitlebarControls } from './components/CollapsedTitlebarControls';
import { AppShellTopBar } from './components/TopBar';
import { AppShellMain } from './components/Main';
import { AppShellWorkSurface } from './components/WorkSurface';
import { AppShellWorkSurfaceFrame } from './components/WorkSurfaceFrame';
import { AppShellRightTrack } from './components/RightTrack';
import { AppShellRightOverlay } from './components/RightOverlay';
import { AppShellRightControls } from './components/RightControls';
import { AppShellRightTrackControls } from './components/RightTrackControls';
import { AppShellRightPanelSurface } from './components/RightPanelSurface';
import { PanelToggle } from './controls/PanelToggle';
import { TitlebarControls } from './controls/TitlebarControls';
import {
  MenuButton,
  MenuDisabled,
  MenuLink,
  MenuNestedButton,
} from './menu/MenuItem';
import { MenuNav } from './menu/MenuNav';
import { MenuSectionLabel } from './menu/MenuSectionLabel';

const LeftPanel = Object.assign(AppShellLeftPanel, {
  Titlebar: LeftPanelTitlebar,
  CollapsedControls: CollapsedTitlebarControls,
});

const Menu = {
  Nav: MenuNav,
  Link: MenuLink,
  Button: MenuButton,
  NestedButton: MenuNestedButton,
  Disabled: MenuDisabled,
  SectionLabel: MenuSectionLabel,
} as const;

export const AppShell = {
  Provider: AppShellProvider,
  Frame: AppShellFrame,
  LeftPanel,
  TopBar: AppShellTopBar,
  Main: AppShellMain,
  WorkSurface: AppShellWorkSurface,
  WorkSurfaceFrame: AppShellWorkSurfaceFrame,
  RightPanel: {
    Track: AppShellRightTrack,
    Overlay: AppShellRightOverlay,
    Surface: AppShellRightPanelSurface,
    Controls: AppShellRightControls,
    TrackControls: AppShellRightTrackControls,
  },
  Menu,
  PanelToggle,
  TitlebarControls,
} as const;

export { AppShellContext, useAppShellContext } from './context/AppShellContext';
export type { AppShellContextValue } from './context/AppShellContext';
export { appShellStorage } from './storage/appShellStorage';
export { APP_SHELL_STORAGE_KEYS } from './storage/keys';
export { useAppShellLeftPanelController } from './hooks/useAppShellLeftPanelController';
export { useAppShellRightOverlayPanelController } from './hooks/useAppShellRightOverlayPanelController';
export { useAppShellRightTrackPanelController } from './hooks/useAppShellRightTrackPanelController';
export * from './metrics';
