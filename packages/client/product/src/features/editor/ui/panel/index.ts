import { PanelProvider } from './components/Provider'
import { PanelRoot } from './components/Root'
import { PanelHeader } from './components/Header'
import { PanelBody } from './components/Body'
import { PanelTabs } from './components/Tabs'
import { PanelTab } from './components/Tab'
import { PanelResizeHandle } from './components/ResizeHandle'

export const Panel = {
  Provider: PanelProvider,
  Root: PanelRoot,
  Header: PanelHeader,
  Body: PanelBody,
  Tabs: PanelTabs,
  Tab: PanelTab,
  ResizeHandle: PanelResizeHandle,
} as const

export { usePanelResize } from './hooks/usePanelResize'
