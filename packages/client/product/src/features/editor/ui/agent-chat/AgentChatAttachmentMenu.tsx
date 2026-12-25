import { ContextMenu } from '@repo/ui-kit/overlays';
import { File, Folder, Plus } from '@repo/ui-kit/icons';

/** Composer entry point; platform pickers and project changes belong to its caller. */
export function AgentChatAttachmentMenu({
  onFiles,
  onProject,
}: Readonly<{
  onFiles?: () => void;
  onProject?: () => void;
}>) {
  if (!onFiles && !onProject) return null;
  return (
    <ContextMenu>
      <ContextMenu.ButtonTrigger
        label='Add'
        className='flex size-6 items-center justify-center rounded-[6px] text-app-label-faint hover:bg-app-control-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground'
      >
        <Plus size={16} aria-hidden='true' />
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content className='min-w-[210px]'>
        {onProject ? (
          <ContextMenu.Item
            icon={<Folder strokeWidth={1.5} />}
            onSelect={onProject}
          >
            Connect project
          </ContextMenu.Item>
        ) : null}
        {onFiles ? (
          <ContextMenu.Item
            icon={<File strokeWidth={1.5} />}
            onSelect={onFiles}
          >
            Add files
          </ContextMenu.Item>
        ) : null}
      </ContextMenu.Content>
    </ContextMenu>
  );
}
