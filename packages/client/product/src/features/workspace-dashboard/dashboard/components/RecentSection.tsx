import { useState } from 'react';
import { ChevronLeft, ChevronRight } from '@repo/ui-kit/icons';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import { HEADER_ICON_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';
import { useAllRecentWorkspaces } from '../../shared/useAllRecentWorkspaces';
import { CollectionError } from '../../workspace-collection/CollectionError';
import { CollectionLoading } from '../../workspace-collection/CollectionLoading';
import { WorkspaceCard } from '../../workspace-collection/WorkspaceCard';
import {
  DashboardRow,
  DASHBOARD_ROW_GRID_CLASS,
  DASHBOARD_ROW_SIZE,
} from './DashboardRow';
import { DashboardSection } from './DashboardSection';
import { SectionEmpty } from './SectionEmpty';

const TITLE = 'Recents';

export function RecentSection() {
  const { navigate } = useCatalogNavigation();
  const recent = useAllRecentWorkspaces();
  const [page, setPage] = useState(0);

  if (recent.isPending) {
    return (
      <DashboardSection title={TITLE}>
        <CollectionLoading name={TITLE} gridClass={DASHBOARD_ROW_GRID_CLASS} />
      </DashboardSection>
    );
  }

  if (recent.isError) {
    return (
      <DashboardSection title={TITLE}>
        <CollectionError title={TITLE} onRetry={() => void recent.refetch()} />
      </DashboardSection>
    );
  }

  if (recent.data.length === 0) {
    return (
      <DashboardSection title={TITLE}>
        <SectionEmpty>Files you open will appear here.</SectionEmpty>
      </DashboardSection>
    );
  }

  const pages = Math.ceil(recent.data.length / DASHBOARD_ROW_SIZE);
  // The list can shrink under an open page (a file trashed elsewhere): stay on its last page.
  const current = Math.min(page, pages - 1);
  const start = current * DASHBOARD_ROW_SIZE;

  return (
    <DashboardSection
      title={TITLE}
      action={
        <RowPager
          label='recent files'
          canBack={current > 0}
          canForward={current < pages - 1}
          onBack={() => setPage(current - 1)}
          onForward={() => setPage(current + 1)}
        />
      }
    >
      <DashboardRow aria-label='Recent files'>
        {recent.data
          .slice(start, start + DASHBOARD_ROW_SIZE)
          .map((workspace) => (
            <WorkspaceCard
              key={workspace.id}
              workspace={workspace}
              actionSurface={{ kind: 'recent' }}
              onNavigate={(workspaceId) =>
                navigate({ screen: 'editor', workspaceId })
              }
            />
          ))}
      </DashboardRow>
    </DashboardSection>
  );
}

const PAGER_BUTTON_CLASS = `${HEADER_ICON_BUTTON_CLASS_NAME} disabled:pointer-events-none disabled:opacity-40`;

/**
 * Steps a one-row band through the rest of its files. Both arrows are always there, so the header
 * does not change shape; each is live only when there is somewhere to go.
 */
function RowPager({
  label,
  canBack,
  canForward,
  onBack,
  onForward,
}: {
  label: string;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
}) {
  return (
    <div className='flex items-center gap-1'>
      <button
        type='button'
        aria-label={`Previous ${label}`}
        className={PAGER_BUTTON_CLASS}
        disabled={!canBack}
        onClick={onBack}
      >
        <ChevronLeft aria-hidden='true' size={16} strokeWidth={1.5} />
      </button>
      <button
        type='button'
        aria-label={`Next ${label}`}
        className={PAGER_BUTTON_CLASS}
        disabled={!canForward}
        onClick={onForward}
      >
        <ChevronRight aria-hidden='true' size={16} strokeWidth={1.5} />
      </button>
    </div>
  );
}
