import { ContextMenu } from '@repo/ui-kit/overlays';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** "Export…" item — rendered whenever the selection is non-empty (`meta.canExport`).
 *  Exports each selected node's configured settings (or a default SVG). */
export function ExportItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canExport) return null;
  return (
    <>
      <ContextMenu.Item onSelect={actions.export}>Export…</ContextMenu.Item>
      <ContextMenu.Item onSelect={actions.exportHtml}>
        Export HTML…
      </ContextMenu.Item>
    </>
  );
}
