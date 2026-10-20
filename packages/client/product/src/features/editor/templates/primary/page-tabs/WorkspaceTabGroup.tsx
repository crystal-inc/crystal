import { RequireWorkspaceCatalog } from '@/features/workspace-catalog';
import { useWorkspaceSummary } from '@/features/workspace-catalog/queries/useWorkspaceSummary';
import type { ReactNode } from 'react';
import { Folder, X } from '@repo/ui-kit/icons';
import { PAGE_STRIP_FOCUS_RING_CLASS_NAME } from './styles';
import { PageTabLabel } from './PageTabLabel';
export function WorkspaceTabGroup({
  name,
  workspaceId,
  children,
  onClose,
}: {
  name: string;
  workspaceId: string;
  children: ReactNode;
  onClose(): void;
}) {
  const fallbackLabel = <PageTabLabel>{name}</PageTabLabel>;
  return (
    <div
      role='group'
      aria-label={name}
      className='relative isolate flex h-[30px] min-w-min flex-[0_1_auto] self-end items-center gap-0.5 px-0.5'
    >
      <span
        aria-hidden='true'
        className='pointer-events-none absolute inset-0 -z-10 rounded-xl border border-[var(--page-tab-active-edge)] bg-[var(--workspace-tab-group-bg)]'
      />
      <span
        className='flex h-[30px] max-w-[80px] shrink-0 items-center gap-1 px-1.5 text-caption text-foreground-secondary'
        title={name}
      >
        <Folder size={12} className='shrink-0' aria-hidden='true' />
        <RequireWorkspaceCatalog
          pending={fallbackLabel}
          failed={() => fallbackLabel}
        >
          <WorkspaceName workspaceId={workspaceId} fallback={name} />
        </RequireWorkspaceCatalog>
      </span>
      <span
        role='separator'
        aria-orientation='vertical'
        className='mx-1 h-3.5 w-px shrink-0 bg-[var(--page-tab-active-edge)]'
      />
      {children}
      <span
        role='separator'
        aria-orientation='vertical'
        className='mx-1 h-3.5 w-px shrink-0 bg-[var(--page-tab-active-edge)]'
      />
      <button
        type='button'
        onClick={onClose}
        title={`Close ${name} tabs`}
        aria-label={`Close ${name} tabs`}
        className={`relative flex size-[26px] shrink-0 items-center justify-center rounded-lg text-foreground-secondary hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground ${PAGE_STRIP_FOCUS_RING_CLASS_NAME}`}
      >
        <X size={13} aria-hidden='true' />
      </button>
    </div>
  );
}

function WorkspaceName({
  workspaceId,
  fallback,
}: {
  workspaceId: string;
  fallback: string;
}) {
  const summary = useWorkspaceSummary(workspaceId);
  return <PageTabLabel>{summary.data?.name ?? fallback}</PageTabLabel>;
}
