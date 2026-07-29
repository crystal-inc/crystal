import { AppShellProvider } from './components/Provider';
import { AppShellFrame } from './components/Frame';
import { AppShellLeftPanel } from './components/LeftPanel';
import { AppShellTopBar } from './components/TopBar';
import { AppShellMain } from './components/Main';
import { AppShellWorkSurface } from './components/WorkSurface';
import { AppShellWorkSurfaceFrame } from './components/WorkSurfaceFrame';
import { AppShellRightTrack } from './components/RightTrack';
import { AppShellRightOverlay } from './components/RightOverlay';
import { AppShellRightControls } from './components/RightControls';
import { PanelToggle } from './controls/PanelToggle';
import { TitlebarControls } from './controls/TitlebarControls';

export const AppShell = {
  Provider: AppShellProvider,
  Frame: AppShellFrame,
  LeftPanel: AppShellLeftPanel,
  TopBar: AppShellTopBar,
  Main: AppShellMain,
  WorkSurface: AppShellWorkSurface,
  WorkSurfaceFrame: AppShellWorkSurfaceFrame,
  RightTrack: AppShellRightTrack,
  RightOverlay: AppShellRightOverlay,
  RightControls: AppShellRightControls,
  PanelToggle,
  TitlebarControls,
} as const;

export { AppShellContext, useAppShellContext } from './context/AppShellContext';
export type { AppShellContextValue } from './context/AppShellContext';
export { appShellStorage } from './storage/appShellStorage';
export { APP_SHELL_STORAGE_KEYS } from './storage/keys';
export { useAppShellLeftPanelController } from './hooks/useAppShellLeftPanelController';
export * from './metrics';
