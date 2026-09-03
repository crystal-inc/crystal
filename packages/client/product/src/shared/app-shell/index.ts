import { AppShellProvider } from './components/Provider';
import { AppShellFrame } from './components/Frame';
import { AppShellLeftPanel } from './components/LeftPanel';
import { LeftPanelTitlebar } from './components/LeftPanelTitlebar';
import { CollapsedTitlebarControls } from './components/CollapsedTitlebarControls';
import { AppShellTopBar } from './components/TopBar';
import { AppShellMain } from './components/Main';
import { AppShellWorkSpace } from './components/WorkSpace';
import { AppShellWorkSurface } from './components/WorkSurface';
import { AppShellWorkSurfaceFrame } from './components/WorkSurfaceFrame';
import { AppShellRightTrack } from './components/RightTrack';
import { AppShellRightOverlay } from './components/RightOverlay';
import { AppShellRightControls } from './components/RightControls';
import { AppShellRightTrackControls } from './components/RightTrackControls';
import { AppShellRightPanelSurface } from './components/RightPanelSurface';
import { PanelToggle } from './controls/PanelToggle';
import { TitlebarControls } from './controls/TitlebarControls';
import { BackButton } from './controls/BackButton';
import {
  MenuButton,
  MenuDisabled,
  MenuLink,
  MenuNestedButton,
} from './menu/item';
import { MenuNav } from './menu/MenuNav';
import { MenuList } from './menu/MenuList';
import { MenuSectionLabel } from './menu/MenuSectionLabel';
import { MenuSectionHeader } from './menu/MenuSectionHeader';
import { MenuContainer } from './menu/MenuContainer';
import { MenuIndent } from './menu/MenuIndent';
import { MenuSection } from './menu/MenuSection';
import { MenuDisclosure } from './menu/disclosure';

const LeftPanel = Object.assign(AppShellLeftPanel, {
  Titlebar: LeftPanelTitlebar,
  CollapsedControls: CollapsedTitlebarControls,
});

const Menu = {
  Container: MenuContainer,
  Section: MenuSection,
  Indent: MenuIndent,
  Nav: MenuNav,
  List: MenuList,
  Link: MenuLink,
  Button: MenuButton,
  NestedButton: MenuNestedButton,
  Disabled: MenuDisabled,
  SectionHeader: MenuSectionHeader,
  SectionLabel: MenuSectionLabel,
  Disclosure: MenuDisclosure,
} as const;

export const AppShell = {
  Provider: AppShellProvider,
  Frame: AppShellFrame,
  LeftPanel,
  TopBar: AppShellTopBar,
  Main: AppShellMain,
  WorkSpace: AppShellWorkSpace,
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
  BackButton,
  TitlebarControls,
} as const;

export {
  menuItemClassName,
  MENU_ITEM_GLYPH_PX,
  type MenuItemEmphasis,
} from './menu/item/menuItemClassName';
export { MENU_INDENT_PX } from './menu/MenuIndent';
export { AppShellContext, useAppShellContext } from './context/AppShellContext';
export type { AppShellContextValue } from './context/AppShellContext';
export { appShellStorage } from './storage/appShellStorage';
export { APP_SHELL_STORAGE_KEYS } from './storage/keys';
export { useAppShellLeftPanelController } from './hooks/useAppShellLeftPanelController';
export { useAppShellRightOverlayPanelController } from './hooks/useAppShellRightOverlayPanelController';
export { useAppShellRightTrackPanelController } from './hooks/useAppShellRightTrackPanelController';
export { useAppShellWorkSpaceController } from './hooks/useAppShellWorkSpaceController';
export * from './metrics';
export {
  CONTROL_TILE_CLASS,
  CONTROL_TILE_ACTIVE_CLASS,
  CONTROL_TILE_RESTING_CLASS,
} from './controlTile';
export { APP_CORNER_CLASS, APP_CORNER_RADIUS } from './corners';
export type { WorkSurfaceTopExtension } from './components/work-surface-frame/contour';
