import { Download, File, MoreHorizontal, Pencil } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import type { WorkspaceDoc } from '@repo/workspace';
import { HEADER_ICON_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';
import { useFileActions } from '../shell/useFileActions';

/** The open file's own menu, at the end of its row. */
export function FileOptions({
  doc,
  name,
  onRename,
}: {
  doc: WorkspaceDoc;
  name: string;
  onRename: () => void;
}) {
  const { showPages, exportFile } = useFileActions(doc, name);
  return (
    <ContextMenu>
      <ContextMenu.ButtonTrigger
        label='File options'
        className={HEADER_ICON_BUTTON_CLASS_NAME}
      >
        <MoreHorizontal aria-hidden='true' size={16} strokeWidth={1.5} />
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content>
        <ContextMenu.Item
          icon={<File strokeWidth={1.5} />}
          onSelect={showPages}
        >
          Pages…
        </ContextMenu.Item>
        <ContextMenu.Item
          icon={<Pencil strokeWidth={1.5} />}
          onSelect={onRename}
        >
          Rename file
        </ContextMenu.Item>
        <ContextMenu.Item
          icon={<Download strokeWidth={1.5} />}
          onSelect={exportFile}
        >
          Export .crystal
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
