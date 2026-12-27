import { use, useState, type ReactNode } from 'react';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { useWorkspaceName } from '@/features/editor/core/hooks/useWorkspace';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useClickOrDoubleClick } from '@/shared/dom/useClickOrDoubleClick';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { ChevronDown, ChevronRight } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { WorkspaceNameField } from '../shell/WorkspaceNameField';
import { WorkspaceNamePlaceholder } from '../shell/WorkspaceNamePlaceholder';
import { WorkSpaceContext } from '../WorkSpaceContext';
import { FileOptions } from './FileOptions';
import { NewChatButton } from './NewChatButton';
import { ProjectMark } from '@/shared/app-shell/sidebar/ProjectMark';
import {
  SIDEBAR_LIST_CLASS_NAME,
  SIDEBAR_ROW_CLASS_NAME,
} from '@/shared/app-shell/sidebar/rowStyles';

/** The open file's row over its chats. Without a catalog to name it, only the latter. */
export function OpenFile({
  workspaceId,
  named,
  children,
}: {
  workspaceId: string | null;
  named: boolean;
  children?: ReactNode;
}) {
  // A file that is still opening has none yet.
  const workSpace = use(WorkSpaceContext);
  const [expanded, setExpanded] = useState(true);
  // The row of the open chat marks the place; without one in sight, the file's does.
  const chatShown =
    expanded &&
    !!workSpace?.chatOpen &&
    (workSpace.view.kind === 'chat' || workSpace.draftChat !== null);
  return (
    <div
      className={cn(SIDEBAR_LIST_CLASS_NAME, 'shrink-0', expanded && 'pb-1.5')}
    >
      {named ? (
        <OpenFileRow
          workspaceId={workspaceId}
          expanded={expanded}
          current={!chatShown}
          onToggle={() => setExpanded(!expanded)}
          onNewChat={() => {
            setExpanded(true);
            workSpace?.newChat();
          }}
          canCreateChat={workSpace?.canCreateChat ?? false}
        />
      ) : null}
      {expanded || !named ? children : null}
    </div>
  );
}

function OpenFileRow({
  workspaceId,
  expanded,
  current,
  canCreateChat,
  onToggle,
  onNewChat,
}: {
  workspaceId: string | null;
  expanded: boolean;
  current: boolean;
  canCreateChat: boolean;
  onToggle: () => void;
  onNewChat: () => void;
}) {
  const { name, rename, pending } = useWorkspaceName(workspaceId);
  const doc = useOptionalWorkspaceDoc();
  const [renaming, setRenaming] = useState(false);
  const nameClicks = useClickOrDoubleClick({
    onClick: onToggle,
    onDoubleClick: () => setRenaming(true),
  });
  const Chevron = expanded ? ChevronDown : ChevronRight;
  if (pending)
    return (
      <div className='flex h-[30px] items-center pl-[26px]'>
        <WorkspaceNamePlaceholder />
      </div>
    );
  return (
    <div className='group/row relative'>
      {renaming ? (
        <WorkspaceNameField
          name={name}
          onRename={rename}
          onEditingComplete={() => setRenaming(false)}
          className='h-[30px] w-full min-w-0 rounded-[10px] bg-[var(--app-field-bg)] pr-2 pl-8 text-[13px] leading-5 font-medium text-foreground [box-shadow:var(--app-control-shadow)] focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
        />
      ) : (
        <button
          type='button'
          aria-expanded={expanded}
          aria-current={current ? 'page' : undefined}
          className={cn(
            SIDEBAR_ROW_CLASS_NAME,
            'pl-8 font-medium',
            // Clear of the new chat, and of the options once the row is pointed at.
            'pr-8',
            doc &&
              'group-focus-within/row:pr-14 group-hover/row:pr-14 group-has-[[aria-haspopup][aria-expanded=true]]/row:pr-14',
          )}
          {...nameClicks}
        >
          <OverflowFadeText
            title={name}
            tooltipPlacement='right'
            className='min-w-0 flex-1'
            {...REPLAY_PRIVATE}
          >
            {name}
          </OverflowFadeText>
        </button>
      )}
      {/* The mark says what the row is; pointed at, what a click does to its chats. It stays the
          same element while the name is edited, so nothing beside the name moves. */}
      <span
        aria-hidden='true'
        className={cn(
          'absolute inset-y-0 left-0 flex w-8 items-center pl-[var(--sidebar-row-inset)] text-[var(--editor-list-text)]',
          renaming && 'pointer-events-none',
        )}
        onClick={onToggle}
      >
        <ProjectMark open className='group-hover/row:hidden' />
        <Chevron
          size={16}
          strokeWidth={1.5}
          className='hidden shrink-0 group-hover/row:block'
        />
      </span>
      {renaming ? null : (
        <div className='absolute inset-y-0 right-1 flex items-center'>
          {doc ? (
            <div className='pointer-events-none flex opacity-0 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100 group-hover/row:pointer-events-auto group-hover/row:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100'>
              <FileOptions
                doc={doc}
                name={name}
                onRename={() => setRenaming(true)}
              />
            </div>
          ) : null}
          <NewChatButton
            project={name}
            disabled={!canCreateChat}
            onClick={onNewChat}
          />
        </div>
      )}
    </div>
  );
}
