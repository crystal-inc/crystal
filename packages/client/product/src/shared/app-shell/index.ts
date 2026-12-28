import { AppShellFrame } from './components/Frame';
import { AppShellTopBar } from './components/TopBar';
import { AppShellMain } from './components/Main';
import { AppShellWorkSurface } from './components/WorkSurface';
import { AppShellWorkSurfaceFrame } from './components/WorkSurfaceFrame';
import { AppShellRightOverlay } from './components/RightOverlay';
import { AppShellRightControls } from './components/RightControls';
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
  Frame: AppShellFrame,
  TopBar: AppShellTopBar,
  Main: AppShellMain,
  WorkSurface: AppShellWorkSurface,
  WorkSurfaceFrame: AppShellWorkSurfaceFrame,
  RightPanel: {
    Overlay: AppShellRightOverlay,
    Controls: AppShellRightControls,
  },
  Menu,
} as const;

export {
  menuItemClassName,
  MENU_ITEM_GLYPH_PX,
  type MenuItemEmphasis,
} from './menu/item/menuItemClassName';
export { MENU_INDENT_PX } from './menu/MenuIndent';
export { appShellStorage } from './storage/appShellStorage';
export { APP_SHELL_STORAGE_KEYS } from './storage/keys';
export { useAppShellLeftPanelController } from './hooks/useAppShellLeftPanelController';
export { useAppShellRightOverlayPanelController } from './hooks/useAppShellRightOverlayPanelController';
export { useAppShellWorkSpaceController } from './hooks/useAppShellWorkSpaceController';
export * from './metrics';
export {
  CONTROL_TILE_CLASS,
  CONTROL_TILE_ACTIVE_CLASS,
  CONTROL_TILE_RESTING_CLASS,
} from './controlTile';
export {
  PANEL_CARD_CLASS,
  PANEL_CARD_HEADER_CLASS,
  PANEL_CARD_ROW_CLASS,
} from './panelCard';
export { APP_CORNER_CLASS, APP_CORNER_RADIUS } from './corners';
