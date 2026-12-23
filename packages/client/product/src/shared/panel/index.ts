import { PanelProvider } from './components/Provider';
import { PanelDocked } from './components/Docked';
import { PanelRegion } from './components/Region';
import { PanelContent } from './components/Content';
import { PanelHeader } from './components/Header';
import { PanelBody } from './components/Body';
import { PanelResizeHandle } from './components/ResizeHandle';

export const Panel = {
  Provider: PanelProvider,
  Docked: PanelDocked,
  Region: PanelRegion,
  Content: PanelContent,
  Header: PanelHeader,
  Body: PanelBody,
  ResizeHandle: PanelResizeHandle,
} as const;

export { usePanelResize } from './hooks/usePanelResize';
export { usePanelController } from './hooks/usePanelController';
export { usePanelContext } from './context/PanelContext';
export {
  PanelReveal,
  PanelRevealBody,
  PanelFold,
  usePanelRevealMotion,
} from './components/Reveal';
export type { PanelRevealMotion } from './components/Reveal';
export { PANEL_RESIZE_HANDLE_THICKNESS } from './components/ResizeHandle';
export { panelAxis, panelGrowsPositive, clampPanelSize } from './geometry';
export type { PanelAxis, PanelSide } from './geometry';
export type { PanelContextValue } from './context/PanelContext';
export type {
  PanelControllerOptions,
  PanelPersistence,
} from './hooks/usePanelController';
