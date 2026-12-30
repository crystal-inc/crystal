import { useState } from 'react';
import { useAgentFileStatuses } from '@/features/agent/hooks/useAgentFileStatuses';
import type { AgentFileStatus } from '@/features/agent/domain/agentFileStatus';
import { AgentStatusMark } from '@/features/agent/ui/AgentStatusMark';
import { setPendingNewChat } from '@/features/editor/core/pending-prompt/pendingEditorPrompt';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import {
  useCatalogNavigation,
  useRenameWorkspaceInPlace,
} from '@/features/workspace-catalog';
import { useAllRecentWorkspaces } from '@/features/workspace-dashboard/shared/useAllRecentWorkspaces';
import { useClickOrDoubleClick } from '@/shared/dom/useClickOrDoubleClick';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { cn } from '@repo/ui-kit/utils/cn';
import { NewChatButton } from './NewChatButton';
import { ProjectMark } from '@/shared/app-shell/sidebar/ProjectMark';
import { SIDEBAR_ROW_CLASS_NAME } from '@/shared/app-shell/sidebar/rowStyles';
import { SidebarNameField } from './SidebarNameField';
import { useSidebarQuery } from './SidebarQuery';

const FILE_PAGE_SIZE = 8;

/** The reader's other files, the last opened first. Needs a ready catalog. */
export function OtherFiles({ openId }: { openId: string | null }) {
  const { navigate } = useCatalogNavigation();
  const rename = useRenameWorkspaceInPlace();
  const recent = useAllRecentWorkspaces();
  const statusOf = useAgentFileStatuses();
  // Held beside the list it renames: closing the field reads the list again at once, where a
  // row of its own would show the old name until the list's queries report the new one.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [limit, setLimit] = useState(FILE_PAGE_SIZE);
  const search = useSidebarQuery().trim().toLowerCase();
  const files = recent.data.filter(
    (file) => file.id !== openId && file.name.toLowerCase().includes(search),
  );
  // A file the agent has something to say about is listed however long ago it was open.
  const shown = files.filter(
    (file, index) => index < limit || statusOf(file.id) !== undefined,
  );
  return (
    <>
      {shown.map((file) => (
        <OtherFileRow
          key={file.id}
          name={file.name}
          status={statusOf(file.id)}
          renaming={file.id === renamingId}
          onStartRename={() => setRenamingId(file.id)}
          onEndRename={() => setRenamingId(null)}
          onOpen={() => navigate({ screen: 'editor', workspaceId: file.id })}
          onRename={(name) => rename(file.id, name)}
          onNewChat={() => {
            setPendingNewChat(file.id);
            navigate({ screen: 'editor', workspaceId: file.id });
          }}
        />
      ))}
      {files.length > shown.length ? (
        <button
          type='button'
          className={SIDEBAR_ROW_CLASS_NAME}
          onClick={() => setLimit(limit + FILE_PAGE_SIZE)}
        >
          Show more
        </button>
      ) : null}
    </>
  );
}

function OtherFileRow({
  name,
  status,
  renaming,
  onStartRename,
  onEndRename,
  onOpen,
  onRename,
  onNewChat,
}: {
  name: string;
  status: AgentFileStatus | undefined;
  renaming: boolean;
  onStartRename: () => void;
  onEndRename: () => void;
  onOpen: () => void;
  onRename: (name: string) => void;
  onNewChat: () => void;
}) {
  const clicks = useClickOrDoubleClick({
    onClick: onOpen,
    onDoubleClick: onStartRename,
  });
  return (
    <div className='group/row relative shrink-0'>
      {renaming ? (
        <SidebarNameField
          label='File name'
          name={name}
          onRename={onRename}
          onEditingComplete={onEndRename}
          className='pl-8'
        />
      ) : (
        <button
          type='button'
          className={cn(
            SIDEBAR_ROW_CLASS_NAME,
            'pl-8 group-focus-within/row:pr-8 group-hover/row:pr-8',
            status && 'pr-8',
          )}
          {...clicks}
        >
          <OverflowFadeText
            title={name}
            tooltipPlacement='right'
            className='min-w-0 flex-1'
            {...REPLAY_PRIVATE}
          >
            {name}
          </OverflowFadeText>
          {/* Gives its place to the row's button, and still names the row then. */}
          {status ? (
            <AgentStatusMark
              status={status}
              className='absolute top-[7px] right-2 group-focus-within/row:opacity-0 group-hover/row:opacity-0'
            />
          ) : null}
        </button>
      )}
      <ProjectMark className='pointer-events-none absolute top-[7px] left-[var(--sidebar-row-inset)]' />
      {renaming ? null : (
        <div className='pointer-events-none absolute inset-y-0 right-1 flex items-center opacity-0 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100 group-hover/row:pointer-events-auto group-hover/row:opacity-100'>
          <NewChatButton project={name} onClick={onNewChat} />
        </div>
      )}
    </div>
  );
}
