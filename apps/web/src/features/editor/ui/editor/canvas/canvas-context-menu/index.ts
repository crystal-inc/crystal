import { Root } from './components/Root';
import { Trigger } from './components/Trigger';
import { Content } from './components/Content';
import { WrapInFrameItem } from './components/WrapInFrameItem';
import { ConvertToSectionItem } from './components/ConvertToSectionItem';
import { ConvertToFrameItem } from './components/ConvertToFrameItem';
import { UngroupItem } from './components/UngroupItem';

export { useCanvasContextMenu, CanvasContextMenuProvider } from './context/CanvasContextMenuContext';

export const CanvasContextMenu = {
  Root,
  Trigger,
  Content,
  WrapInFrameItem,
  ConvertToSectionItem,
  ConvertToFrameItem,
  UngroupItem,
} as const;
