/**
 * Workspace-picker action: import a live URL into a brand-new workspace.
 *
 * Sibling to the existing import action — same visual language (raw Tailwind,
 * `importing` boolean + `error` string state). Delegates the entire flow
 * (capture → convert → new workspace → insert) to `importWebPage`; the only
 * domain logic here is calling it and surfacing its rejection.
 */
import { useState } from 'react';
import { importWebPage } from '@/features/web-import/core/importWebPage';

interface ImportFromWebButtonProps {
  /** Called with the new workspace id once the import succeeds. */
  onImported: (workspaceId: string) => void;
}

export function ImportFromWebButton({ onImported }: ImportFromWebButtonProps) {
  const [url, setUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleImport = async () => {
    const trimmed = url.trim();
    if (!trimmed || importing) return;
    setImporting(true);
    setError(null);
    try {
      const { workspaceId } = await importWebPage(trimmed);
      onImported(workspaceId);
    } catch (err) {
      console.error('web import error:', err);
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className='flex flex-col gap-2'>
      <div className='flex items-center gap-2'>
        <input
          type='url'
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleImport();
          }}
          placeholder='https://example.com'
          disabled={importing}
          className='px-3 py-2 rounded-lg border border-foreground/10 bg-panel-input-bg text-sm text-foreground placeholder:text-foreground-muted focus:outline-none focus:border-foreground/20 disabled:opacity-50'
        />
        <button
          type='button'
          onClick={handleImport}
          disabled={importing || url.trim().length === 0}
          className='px-4 py-2 rounded-lg border border-foreground/10 text-sm font-medium text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer disabled:opacity-50'
        >
          {importing ? 'Importing...' : 'Import from web'}
        </button>
      </div>
      {error && (
        <div
          role='alert'
          className='p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-sm text-red-400'
        >
          {error}
        </div>
      )}
    </div>
  );
}
