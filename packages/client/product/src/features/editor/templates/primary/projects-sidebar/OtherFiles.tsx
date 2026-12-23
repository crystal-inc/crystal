import { useState } from 'react';
import { setPendingNewChat } from '@/features/editor/core/pending-prompt/pendingEditorPrompt';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import { useAllRecentWorkspaces } from '@/features/workspace-dashboard/shared/useAllRecentWorkspaces';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { cn } from '@repo/ui-kit/utils/cn';
import { NewChatButton } from './NewChatButton';
import { ProjectMark } from '@/shared/app-shell/sidebar/ProjectMark';
import { SIDEBAR_ROW_CLASS_NAME } from '@/shared/app-shell/sidebar/rowStyles';
import { useSidebarQuery } from './SidebarQuery';

const FILE_PAGE_SIZE = 8;

/** The reader's other files, the last opened first. Needs a ready catalog. */
export function OtherFiles({ openId }: { openId: string | null }) {
  const { navigate } = useCatalogNavigation();
  const recent = useAllRecentWorkspaces();
  const [limit, setLimit] = useState(FILE_PAGE_SIZE);
  const search = useSidebarQuery().trim().toLowerCase();
  const files = recent.data.filter(
    (file) => file.id !== openId && file.name.toLowerCase().includes(search),
  );
  return (
    <>
      {files.slice(0, limit).map((file) => (
        <div key={file.id} className='group/row relative shrink-0'>
          <button
            type='button'
            className={cn(
              SIDEBAR_ROW_CLASS_NAME,
              'group-focus-within/row:pr-8 group-hover/row:pr-8',
            )}
            onClick={() => navigate({ screen: 'editor', workspaceId: file.id })}
          >
            <ProjectMark />
            <OverflowFadeText
              title={file.name}
              tooltipPlacement='right'
              className='min-w-0 flex-1'
              {...REPLAY_PRIVATE}
            >
              {file.name}
            </OverflowFadeText>
          </button>
          <div className='pointer-events-none absolute inset-y-0 right-1 flex items-center opacity-0 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100 group-hover/row:pointer-events-auto group-hover/row:opacity-100'>
            <NewChatButton
              project={file.name}
              onClick={() => {
                setPendingNewChat(file.id);
                navigate({ screen: 'editor', workspaceId: file.id });
              }}
            />
          </div>
        </div>
      ))}
      {files.length > limit ? (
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
