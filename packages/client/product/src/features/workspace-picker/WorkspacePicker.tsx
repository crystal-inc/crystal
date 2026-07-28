import { lazy, Suspense } from 'react';
import { Plus, Trash2 } from '@repo/ui-kit/icons';
import { workspaceDbName, type WorkspaceId } from '@repo/workspace';
import { useQuery } from '@tanstack/react-query';
import { useNavigation } from '@/navigation/RouterProvider';
import { ImportFigButton } from '@/features/figma-import';
import { ImportFromWebButton } from '@/features/web-import/ui/ImportFromWebButton';
import { previewStyle } from '@/shared/utils/workspaceGradient';
import blueLogo from '@/assets/icons/blue_logo.svg';
import {
  createWorkspace,
  listWorkspacePickerWorkspaces,
  useWorkspaceCatalog,
  workspaceCatalogQueryKeys,
} from '@/features/workspace-catalog';

// Keep the build constant direct: the validated `env` object is runtime-created,
// which prevents Rolldown from eliminating this lazy import from normal builds.
const E2EFixtureLauncher =
  import.meta.env.MODE === 'e2e'
    ? lazy(() =>
        import('@/features/e2e-fixtures/E2EFixtureLauncher').then((module) => ({
          default: module.E2EFixtureLauncher,
        })),
      )
    : null;

function relativeDate(ts: number): string {
  const diff = Date.now() - ts;
  const day = 86_400_000;
  if (diff < day) return 'Today';
  if (diff < 2 * day) return 'Yesterday';
  const days = Math.floor(diff / day);
  if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.floor(days / 7)} weeks ago`;
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function WorkspacePicker() {
  const { catalog, identity, queryOptions } = useWorkspaceCatalog();
  const workspacesQuery = useQuery({
    queryKey: workspaceCatalogQueryKeys.picker(identity.userId),
    queryFn: () => listWorkspacePickerWorkspaces(catalog, identity.userId),
    ...queryOptions,
  });
  const { navigate } = useNavigation();

  const openEditor = (id: string) =>
    navigate({ screen: 'editor', workspaceId: id });

  const handleCreate = async () => {
    const workspace = await createWorkspace({ catalog });
    openEditor(workspace.id);
  };

  const handleDelete = async (id: WorkspaceId) => {
    if (!window.confirm('Delete this workspace? This cannot be undone.'))
      return;
    await catalog.trashWorkspace(id, identity.userId, Date.now());
    try {
      indexedDB.deleteDatabase(workspaceDbName(id));
    } catch {
      // Non-fatal — the doc just lingers until site data is cleared.
    }
  };

  const loading = workspacesQuery.isPending;
  const workspaces = workspacesQuery.data ?? [];

  return (
    <div className='min-h-screen bg-bg px-6 py-16'>
      <div className='mx-auto w-full max-w-5xl'>
        {/* Brand + actions */}
        <header className='mb-9 flex items-end justify-between gap-4'>
          <div className='flex items-center gap-3'>
            <img src={blueLogo} alt='' className='h-10 w-auto' />
            <div>
              <h1 className='font-display text-display font-medium leading-tight text-foreground'>
                Workspaces
              </h1>
              <p className='text-title text-foreground-subtle'>
                Pick up where you left off
              </p>
            </div>
          </div>

          <div className='flex items-center gap-1'>
            <ImportFromWebButton onImported={openEditor} />
            <ImportFigButton onImported={openEditor} />
          </div>
        </header>

        {E2EFixtureLauncher ? (
          <Suspense fallback={null}>
            <E2EFixtureLauncher />
          </Suspense>
        ) : null}

        <div className='grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3'>
          {/* New workspace */}
          <button
            type='button'
            onClick={handleCreate}
            className='group flex aspect-[16/10] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-foreground/15 text-foreground-subtle transition-colors hover:border-foreground/30 hover:bg-surface-hover hover:text-foreground cursor-pointer'
          >
            <span className='flex h-9 w-9 items-center justify-center rounded-full bg-foreground/[0.06] transition-colors group-hover:bg-foreground/10'>
              <Plus size={18} strokeWidth={2.25} />
            </span>
            <span className='text-section-label font-medium'>
              New workspace
            </span>
          </button>

          {loading
            ? Array.from({ length: 2 }).map((_, i) => (
                <div
                  key={i}
                  className='aspect-[16/10] animate-pulse rounded-2xl bg-foreground/[0.05]'
                />
              ))
            : workspaces.map((ws) => {
                const initial = ws.name.trim().charAt(0).toUpperCase() || 'U';
                return (
                  <div
                    key={ws.id}
                    className='group cursor-pointer'
                    onClick={() => openEditor(ws.id)}
                  >
                    <div className='relative aspect-[16/10] overflow-hidden rounded-2xl ring-1 ring-foreground/[0.06] transition-all duration-200 group-hover:-translate-y-1 group-hover:ring-foreground/10 group-hover:shadow-[0_12px_32px_rgba(0,0,0,0.12)]'>
                      <div
                        className='absolute inset-0'
                        style={previewStyle(ws.id)}
                      />
                      <span className='absolute inset-0 flex select-none items-center justify-center font-display text-display-lg font-medium leading-none text-white/55'>
                        {initial}
                      </span>
                      {/* soft top sheen */}
                      <div className='pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent' />
                      <button
                        type='button'
                        aria-label='Delete workspace'
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(ws.id);
                        }}
                        className='absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-lg bg-white/70 text-foreground-secondary opacity-0 backdrop-blur transition-all hover:bg-white hover:text-foreground group-hover:opacity-100 cursor-pointer'
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>

                    <div className='mt-2.5 px-0.5'>
                      <div className='truncate font-display text-title font-medium text-foreground'>
                        {ws.name}
                      </div>
                      <div className='text-label text-foreground-subtle'>
                        {relativeDate(ws.lastOpenedAt ?? ws.updatedAt)}
                      </div>
                    </div>
                  </div>
                );
              })}
        </div>
      </div>
    </div>
  );
}
