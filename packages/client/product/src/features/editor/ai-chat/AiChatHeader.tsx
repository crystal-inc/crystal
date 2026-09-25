import { useState } from 'react';
import { MoreHorizontal } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { TaskNameInput } from '@/features/editor/ui/tasks/TaskNameInput';

export interface AiChatHeaderProps {
  task: AiTask;
  onRename(title: string): void;
  onDuplicate(): void;
  onDelete(): void;
}

export function AiChatHeader({
  task,
  onRename,
  onDuplicate,
  onDelete,
}: AiChatHeaderProps) {
  const [renaming, setRenaming] = useState(false);

  return (
    <div
      className='flex min-w-0 flex-1 items-center gap-2'
      data-ai-chat-titlebar
    >
      <div className='min-w-0 flex-1'>
        {renaming ? (
          <TaskNameInput
            title={task.title}
            onRename={onRename}
            onFinish={() => setRenaming(false)}
            className='translate-y-px text-title font-normal'
          />
        ) : (
          <h2 className='translate-y-px truncate text-title font-normal text-foreground'>
            {task.title}
          </h2>
        )}
      </div>
      <ContextMenu>
        <ContextMenu.ButtonTrigger
          label={`Actions for ${task.title}`}
          className='flex size-8 shrink-0 items-center justify-center rounded-[12px] text-foreground-secondary transition-colors hover:bg-app-control-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
        >
          <MoreHorizontal aria-hidden='true' size={16} strokeWidth={1.5} />
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => setRenaming(true)}>
            Rename
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={onDuplicate}>Duplicate</ContextMenu.Item>
          <ContextMenu.Separator />
          <ContextMenu.Item destructive onSelect={onDelete}>
            Delete
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}
