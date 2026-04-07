import { useState, useEffect, useRef } from 'react';
import { storage } from '@/features/editor/core/storage';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import type { WorkspaceMetadata } from '@/features/editor/core/types/workspace';
import { importFigFile } from '@/features/figma-import';

interface WorkspacePickerProps {
  onOpenWorkspace: (id: string) => void;
  onCreateWorkspace: (id: string) => void;
}

export function WorkspacePicker({
  onOpenWorkspace,
  onCreateWorkspace,
}: WorkspacePickerProps) {
  const [workspaces, setWorkspaces] = useState<WorkspaceMetadata[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const createWorkspace = useWorkspaceStore((s) => s.createWorkspace);

  useEffect(() => {
    storage.listWorkspaces().then((list) => {
      setWorkspaces(list);
      setLoading(false);
    });
  }, []);

  const handleCreate = async () => {
    const id = await createWorkspace('Untitled');
    onCreateWorkspace(id);
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setImportError(null);
    try {
      const { workspace, pages } = await importFigFile(file);
      await storage.saveWorkspace(workspace);
      for (const page of pages) {
        await storage.savePage(page);
      }
      onCreateWorkspace(workspace.id);
    } catch (err) {
      console.error('Figma import error:', err);
      setImportError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this workspace? This cannot be undone.'))
      return;
    await storage.deleteWorkspace(id);
    setWorkspaces((prev) => prev.filter((ws) => ws.id !== id));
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

  return (
    <div className='min-h-screen bg-background flex flex-col items-center pt-20 px-4'>
      <div className='w-full max-w-xl'>
        <div className='flex items-center justify-between mb-8'>
          <h1 className='text-2xl font-semibold text-foreground'>Workspaces</h1>
          <div className='flex items-center gap-2'>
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
                onClick={() => onOpenWorkspace(ws.id)}
              >
                <div className='flex flex-col gap-0.5'>
                  <span className='text-sm font-medium text-foreground'>
                    {ws.name}
                  </span>
                  <span className='text-xs text-foreground-muted'>
                    {formatDate(ws.updatedAt)} · {ws.pageCount}{' '}
                    {ws.pageCount === 1 ? 'page' : 'pages'}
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
