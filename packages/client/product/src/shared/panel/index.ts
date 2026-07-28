import { PanelProvider } from './components/Provider'
import { PanelRoot } from './components/Root'
import { PanelHeader } from './components/Header'
import { PanelBody } from './components/Body'
import { PanelTabs } from './components/Tabs'
import { PanelTab } from './components/Tab'
import { PanelResizeHandle } from './components/ResizeHandle'
import { PanelStack } from './components/Stack'

export const Panel = {
  Provider: PanelProvider,
  Root: PanelRoot,
  Header: PanelHeader,
  Body: PanelBody,
  Tabs: PanelTabs,
  Tab: PanelTab,
  ResizeHandle: PanelResizeHandle,
  Stack: PanelStack,
} as const

export { usePanelResize } from './hooks/usePanelResize'
export { usePanelController } from './hooks/usePanelController'
export { usePanelContext } from './context/PanelContext'
export type { PanelContextValue } from './context/PanelContext'
export type {
  PanelControllerOptions,
  PanelPersistence,
} from './hooks/usePanelController'
