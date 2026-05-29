import { useRef, useState } from 'react';
import { workspaceDbName } from '@repo/workspace';
import { useWorkspaceIndex } from '@/features/editor/core/hooks';
import { useNavigation } from '@/app/router';
import { importFigFile } from '@/features/figma-import';
import { ImportFromWebButton } from '@/features/web-import/ui/ImportFromWebButton';
import { WindowDragRegion } from '@/shared/components/WindowDragRegion';

export function WorkspacePicker() {
  const { entries, createWorkspace, removeWorkspace } = useWorkspaceIndex();
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { navigate } = useNavigation();

  const openEditor = (id: string) =>
    navigate({ screen: 'editor', workspaceId: id });

  const handleCreate = async () => {
    const id = await createWorkspace('Untitled');
    openEditor(id);
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setImportError(null);
    try {
      const { workspaceId } = await importFigFile(file);
      openEditor(workspaceId);
    } catch (err) {
      console.error('.fig import error:', err);
      setImportError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this workspace? This cannot be undone.')) return;
    await removeWorkspace(id);
    // Also wipe the associated IndexedDB so a stale id isn't re-listed on
    // next open. `indexedDB.deleteDatabase` is best-effort — y-indexeddb
    // holds no lock outside the active doc, which we never opened here.
    try {
      indexedDB.deleteDatabase(workspaceDbName(id));
    } catch {
      // Non-fatal: the doc will just take up space until the user clears
      // site data. Worth logging for debugging but not user-facing.
    }
  };

  const formatDate = (timestamp: number) => {
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const loading = entries === null;
  const workspaces = entries ?? [];

  return (
    <div className='min-h-screen bg-background flex flex-col items-center pt-20 px-4'>
      <WindowDragRegion />
      <div className='w-full max-w-xl'>
        <div className='flex items-center justify-between mb-8'>
          <h1 className='text-2xl font-semibold text-foreground'>Workspaces</h1>
          <div className='flex items-center gap-2'>
            <ImportFromWebButton onImported={openEditor} />
            <button
              type='button'
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              className='px-4 py-2 rounded-lg border border-foreground/10 text-sm font-medium text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer disabled:opacity-50'
            >
              {importing ? 'Importing...' : 'Import .fig'}
            </button>
            <input
              ref={fileInputRef}
              type='file'
              accept='.fig'
              onChange={handleImport}
              className='hidden'
            />
            <button
              type='button'
              onClick={handleCreate}
              className='px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors cursor-pointer'
            >
              New workspace
            </button>
          </div>
        </div>

        {importError && (
          <div className='mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-sm text-red-400'>
            {importError}
          </div>
        )}

        {loading ? (
          <p className='text-foreground-muted text-sm'>Loading...</p>
        ) : workspaces.length === 0 ? (
          <div className='text-center py-16'>
            <p className='text-foreground-muted text-sm mb-4'>
              No workspaces yet
            </p>
          </div>
        ) : (
          <div className='flex flex-col gap-1'>
            {workspaces.map((ws) => (
              <div
                key={ws.id}
                className='flex items-center justify-between p-3 rounded-lg hover:bg-surface-hover transition-colors group cursor-pointer'
                onClick={() => openEditor(ws.id)}
              >
                <div className='flex flex-col gap-0.5'>
                  <span className='text-sm font-medium text-foreground'>
                    {ws.name}
                  </span>
                  <span className='text-xs text-foreground-muted'>
                    {formatDate(ws.lastOpened)}
                  </span>
                </div>
                <button
                  type='button'
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDelete(ws.id);
                  }}
                  className='opacity-0 group-hover:opacity-100 px-2 py-1 rounded text-xs text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-all cursor-pointer'
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
