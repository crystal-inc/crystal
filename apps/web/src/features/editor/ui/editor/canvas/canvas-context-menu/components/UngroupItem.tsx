import { ContextMenu } from '@repo/ui-kit/overlays';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** "Ungroup" item — rendered when every selected node is unwrappable
 *  (frame or section today). */
export function UngroupItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canUngroup) return null;
  return <ContextMenu.Item onSelect={actions.ungroup}>Ungroup</ContextMenu.Item>;
}
