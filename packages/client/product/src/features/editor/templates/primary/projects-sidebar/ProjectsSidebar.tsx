import { useState, type ReactNode } from 'react';
import { AccountMenu } from '@/features/auth/account-menu/AccountMenu';
import { FeedbackRow } from '@/features/feedback/ui/FeedbackRow';
import { WhatsNewRow } from '@/features/whats-new/ui/WhatsNewRow';
import { useWorkspaceNameAvailability } from '@/features/editor/core/hooks/useWorkspace';
import { Sidebar } from '@/shared/app-shell/sidebar/Sidebar';
import { SidebarHeading } from '@/shared/app-shell/sidebar/SidebarHeading';
import type { SidebarPanel } from '@/shared/app-shell/sidebar/useSidebarPanel';
import { HomeRow } from './HomeRow';
import { NewFileButton } from './NewFileButton';
import { OpenFile } from './OpenFile';
import { OtherFiles } from './OtherFiles';
import { SidebarQueryContext } from './SidebarQuery';
import { SidebarSearch } from './SidebarSearch';

/**
 * The editor's navigation: the way home, the open file's `actions` and a
 * search, that file with its chats (`children`), the other files, and at its
 * foot Feedback and the account. A file that is still opening has the same sidebar without
 * what comes from the file.
 */
export function ProjectsSidebar({
  workspaceId,
  sidebar,
  onHome,
  actions,
  children,
}: {
  workspaceId?: string;
  sidebar: SidebarPanel;
  onHome: () => void;
  /** Rows over the search: what can be started in the open file. */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const named = useWorkspaceNameAvailability() === 'ready';
  return (
    <SidebarQueryContext value={query}>
      <Sidebar
        id='editor-projects'
        label='Projects'
        resizeLabel='Resize projects'
        sidebar={sidebar}
        lead={
          <>
            <HomeRow onClick={onHome} />
            {actions}
            <SidebarSearch query={query} onQueryChange={setQuery} />
          </>
        }
        footRows={
          <>
            <WhatsNewRow />
            <FeedbackRow />
          </>
        }
        foot={<AccountMenu appearance='sidebar' compact={!sidebar.open} />}
      >
        {named ? (
          <SidebarHeading
            action={<NewFileButton openId={workspaceId ?? null} />}
          >
            Projects
          </SidebarHeading>
        ) : null}
        <OpenFile workspaceId={workspaceId ?? null} named={named}>
          {children}
        </OpenFile>
        {named ? <OtherFiles openId={workspaceId ?? null} /> : null}
      </Sidebar>
    </SidebarQueryContext>
  );
}
