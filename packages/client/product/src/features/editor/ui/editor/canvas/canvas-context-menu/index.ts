import { LayerOrderItems } from './components/LayerOrderItems';
import { Root } from './components/Root';
import { Trigger } from './components/Trigger';
import { Content } from './components/Content';
import { WrapInFrameItem } from './components/WrapInFrameItem';
import { WrapInGroupItem } from './components/WrapInGroupItem';
import { ConvertToSectionItem } from './components/ConvertToSectionItem';
import { ConvertToFrameItem } from './components/ConvertToFrameItem';
import { UngroupItem } from './components/UngroupItem';
import { SelectAllWithSameFillItem } from './components/SelectAllWithSameFillItem';
import { SelectAllWithSameStrokeItem } from './components/SelectAllWithSameStrokeItem';
import { SelectAllWithSameTypeItem } from './components/SelectAllWithSameTypeItem';
import { SelectSameSeparator } from './components/SelectSameSeparator';
import { OpenInBrowserItem } from './components/OpenInBrowserItem';
import { OpenInFocusItem } from './components/OpenInFocusItem';
import { ExportItem } from './components/ExportItem';
import { AutoLayoutItem } from './components/AutoLayoutItem';

export { useCanvasContextMenu } from './context/CanvasContextMenuContext';
export { CanvasContextMenuProvider } from './context/CanvasContextMenuProvider';

export const CanvasContextMenu = {
  Root,
  Trigger,
  Content,
  WrapInFrameItem,
  WrapInGroupItem,
  ConvertToSectionItem,
  ConvertToFrameItem,
  UngroupItem,
  AutoLayoutItem,
  LayerOrderItems,
  ExportItem,
  OpenInFocusItem,
  OpenInBrowserItem,
  SelectSameSeparator,
  SelectAllWithSameFillItem,
  SelectAllWithSameStrokeItem,
  SelectAllWithSameTypeItem,
} as const;
