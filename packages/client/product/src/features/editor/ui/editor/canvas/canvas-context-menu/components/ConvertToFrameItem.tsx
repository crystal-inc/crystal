import { ContextMenu } from '@repo/ui-kit/overlays';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** "Convert to frame" item — rendered when every selected node is a section. */
export function ConvertToFrameItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canConvertToFrame) return null;
  return (
    <ContextMenu.Item onSelect={actions.convertToFrame}>
      Convert to frame
    </ContextMenu.Item>
  );
}
