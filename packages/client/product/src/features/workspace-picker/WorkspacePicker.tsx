import { lazy, Suspense, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Plus, Trash2, FileUp } from '@repo/ui-kit/icons';
import { workspaceDbName, type WorkspaceId } from '@repo/workspace';
import { useQuery } from '@tanstack/react-query';
import { useNavigation } from '@/navigation/RouterProvider';
import { importFigFile, type FigmaImportResult } from '@/features/figma-import';
import { ImportFromWebButton } from '@/features/web-import/ui/ImportFromWebButton';
import { ImportWarningsSummary } from '@/shared/components/ImportWarningsSummary';
import { previewStyle } from '@/shared/utils/workspaceGradient';
import blueLogo from '@/assets/icons/blue_logo.svg';
import {
  createWorkspace,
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
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'legacy-picker',
      identity.userId,
    ],
    queryFn: async () => {
      const team = await catalog.getCurrentTeam();
      return catalog.listWorkspaces({
        kind: 'recent',
        teamId: team.id,
        userId: identity.userId,
      });
    },
    ...queryOptions,
  });
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  // A completed-but-imperfect `.fig` import awaiting the user's acknowledgement.
  // The workspace already exists (persisted); navigation is gated so its fidelity
  // losses are seen first — the same "Open workspace" gate web-import uses.
  const [pending, setPending] = useState<FigmaImportResult | null>(null);
  const pendingRef = useRef<FigmaImportResult | null>(null);
  const mountedRef = useRef(true);
  const importGenerationRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { navigate } = useNavigation();

  useMountEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      importGenerationRef.current += 1;
      const abandoned = pendingRef.current;
      pendingRef.current = null;
      abandoned?.dispose();
    };
  });

  const openEditor = (id: string) =>
    navigate({ screen: 'editor', workspaceId: id });

  const handleCreate = async () => {
    const workspace = await createWorkspace({ catalog });
    openEditor(workspace.id);
  };

  const discardPendingImport = () => {
    const abandoned = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    abandoned?.dispose();
  };

  const openPendingImport = () => {
    const selected = pendingRef.current;
    if (!selected) return;
    pendingRef.current = null;
    setPending(null);
    openEditor(selected.workspaceId);
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const importGeneration = ++importGenerationRef.current;
    discardPendingImport();
    setImporting(true);
    setImportError(null);
    try {
      const result = await importFigFile(file, { catalog });
      if (
        !mountedRef.current ||
        importGeneration !== importGenerationRef.current
      ) {
        result.dispose();
        return;
      }
      // Clean import → open straight away (unchanged UX). Imperfect import →
      // hold on the picker with an amber summary until the user proceeds.
      if (result.warnings.length > 0) {
        pendingRef.current = result;
        setPending(result);
      } else {
        openEditor(result.workspaceId);
      }
    } catch (err) {
      if (
        mountedRef.current &&
        importGeneration === importGenerationRef.current
      ) {
        console.error('.fig import error:', err);
        setImportError(err instanceof Error ? err.message : 'Import failed');
      }
    } finally {
      if (
        mountedRef.current &&
        importGeneration === importGenerationRef.current
      ) {
        setImporting(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    }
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
            <button
              type='button'
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              className='flex items-center gap-1.5 rounded-lg px-3 py-2 text-title font-medium text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-50 cursor-pointer'
            >
              <FileUp size={15} />
              {importing ? 'Importing…' : 'Import .fig'}
            </button>
            <input
              ref={fileInputRef}
              type='file'
              accept='.fig'
              onChange={handleImport}
              className='hidden'
            />
          </div>
        </header>

        {importError && (
          <div className='mb-4 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-title text-red-500'>
            {importError}
          </div>
        )}

        {pending && (
          <div className='mb-4 flex flex-col gap-2'>
            <ImportWarningsSummary
              warnings={pending.warnings.map((w) => w.reason)}
            />
            <div className='flex items-center justify-end gap-2'>
              <button
                type='button'
                onClick={discardPendingImport}
                className='h-8 rounded-lg px-3 text-section-label text-foreground-muted transition-colors hover:bg-surface-hover'
              >
                Dismiss
              </button>
              <button
                type='button'
                onClick={openPendingImport}
                className='h-8 rounded-lg bg-primary px-4 text-section-label font-medium text-primary-foreground transition-colors hover:bg-primary/90'
              >
                Open workspace
              </button>
            </div>
          </div>
        )}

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
