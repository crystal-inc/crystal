import { ContextMenu } from '@repo/ui-kit/overlays';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

export function OpenInBrowserItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canOpenInBrowser) return null;
  return (
    <ContextMenu.Item onSelect={actions.openInBrowser}>
      Open in browser
    </ContextMenu.Item>
  );
}
