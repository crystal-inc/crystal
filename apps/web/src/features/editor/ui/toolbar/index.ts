import { ToolbarProvider } from './components/Provider'
import { ToolbarBar } from './components/Bar'
import { ToolbarGroup } from './components/Group'
import { ToolbarButton } from './components/Button'
import { ToolbarSeparator } from './components/Separator'
import { ToolbarMenu } from './components/Menu'
import { ToolbarShortcutBadge } from './components/ShortcutBadge'

export const Toolbar = {
  Provider: ToolbarProvider,
  Bar: ToolbarBar,
  Group: ToolbarGroup,
  Button: ToolbarButton,
  Separator: ToolbarSeparator,
  Menu: ToolbarMenu,
  ShortcutBadge: ToolbarShortcutBadge,
} as const

export type { ToolbarContextValue } from './context/ToolbarContext'
export type { ToolbarMenuItem } from './components/Menu'
export { useToolbarContext } from './context/ToolbarContext'
export { useToolbarOrientation } from './hooks/useToolbarOrientation'
