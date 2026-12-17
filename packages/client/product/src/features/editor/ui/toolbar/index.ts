import { ToolbarProvider } from './components/Provider';
import { ToolbarBar } from './components/Bar';
import { ToolbarGroup } from './components/Group';
import { ToolbarButton } from './components/Button';
import { ToolbarTextButton } from './components/TextButton';
import { ToolbarSeparator } from './components/Separator';
import { ToolbarMenu } from './components/Menu';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';

export const Toolbar = {
  Provider: ToolbarProvider,
  Bar: ToolbarBar,
  Group: ToolbarGroup,
  Button: ToolbarButton,
  TextButton: ToolbarTextButton,
  Separator: ToolbarSeparator,
  Menu: ToolbarMenu,
  ShortcutBadge: MenuShortcutBadge,
} as const;

export type { ToolbarContextValue } from './context/ToolbarContext';
export { useToolbarContext } from './context/ToolbarContext';
export { useToolbarOrientation } from './hooks/useToolbarOrientation';
export { useMenuContext } from './components/Menu';
