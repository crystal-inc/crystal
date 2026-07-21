import { ContextMenu } from '@repo/ui-kit/overlays';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** "Wrap in frame" item — rendered when `meta.canWrap` is true. */
export function WrapInFrameItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canWrap) return null;
  return <ContextMenu.Item onSelect={actions.wrapInContainer}>Wrap in frame</ContextMenu.Item>;
}
