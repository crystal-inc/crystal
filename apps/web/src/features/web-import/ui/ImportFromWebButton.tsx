/**
 * Workspace-picker action: import a live URL into a brand-new workspace.
 *
 * Delegates the whole flow (capture → convert → new workspace → insert) to the `importWebPage`
 * ORCHESTRATION, driven through `useMutation`. `importWebPage` composes several steps (not a single
 * backend proc), so it's a plain `mutationFn` — not an `orpc.*` query util. The component owns
 * surfacing a friendly message on rejection, and gating navigation behind a warning summary so the
 * user SEES any fidelity losses before leaving the picker.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { importWebPage } from '@/features/web-import/core/importWebPage';
import { captureErrorMessage } from '@/features/web-import/api/captureClient';

interface ImportFromWebButtonProps {
  /** Called with the new workspace id once the user proceeds. */
  onImported: (workspaceId: string) => void;
}

/** A completed-but-imperfect import the user hasn't navigated away from yet. */
interface PendingResult {
  workspaceId: string;
  warnings: string[];
}

export function ImportFromWebButton({ onImported }: ImportFromWebButtonProps) {
  const [url, setUrl] = useState('');
  const [pending, setPending] = useState<PendingResult | null>(null);

  const importMutation = useMutation({ mutationFn: (target: string) => importWebPage(target) });

  // Derived view state from the mutation — keeps the JSX below unchanged.
  const importing = importMutation.isPending;
  const error = importMutation.error ? captureErrorMessage(importMutation.error) : null;

  const handleImport = () => {
    const trimmed = url.trim();
    if (!trimmed || importing) return;
    setPending(null);
    importMutation.mutate(trimmed, {
      onSuccess: ({ workspaceId, warnings }) => {
        if (warnings.length > 0) {
          console.warn('web import warnings:', warnings);
          // Hold navigation so the user reads the warnings first.
          setPending({ workspaceId, warnings });
        } else {
          onImported(workspaceId);
        }
      },
      onError: (err) => {
        console.error('web import error:', err);
      },
    });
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
      {pending && (
        <div
          role='status'
          className='flex flex-col gap-2 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-sm text-amber-500'
        >
          <span className='font-medium'>
            Imported with {pending.warnings.length} warning
            {pending.warnings.length === 1 ? '' : 's'}
          </span>
          <ul className='list-disc list-inside space-y-0.5 text-amber-500/90'>
            {pending.warnings.map((warning, i) => (
              <li key={i}>{warning}</li>
            ))}
          </ul>
          <button
            type='button'
            onClick={() => onImported(pending.workspaceId)}
            className='self-start px-3 py-1.5 rounded-lg border border-amber-500/30 text-xs font-medium text-amber-500 hover:bg-amber-500/10 transition-colors cursor-pointer'
          >
            Open workspace
          </button>
        </div>
      )}
    </div>
  );
}
