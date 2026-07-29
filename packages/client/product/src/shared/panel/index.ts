import { PanelProvider } from './components/Provider'
import { PanelDocked } from './components/Docked'
import { PanelHeader } from './components/Header'
import { PanelBody } from './components/Body'
import { PanelTabs } from './components/Tabs'
import { PanelTab } from './components/Tab'
import { PanelResizeHandle } from './components/ResizeHandle'

export const Panel = {
  Provider: PanelProvider,
  Docked: PanelDocked,
  Header: PanelHeader,
  Body: PanelBody,
  Tabs: PanelTabs,
  Tab: PanelTab,
  ResizeHandle: PanelResizeHandle,
} as const

export { usePanelResize } from './hooks/usePanelResize'
export { usePanelController } from './hooks/usePanelController'
export { usePanelContext } from './context/PanelContext'
export type { PanelContextValue } from './context/PanelContext'
export type {
  PanelControllerOptions,
  PanelPersistence,
} from './hooks/usePanelController'
