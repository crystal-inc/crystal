/**
 * Workspace collection action: import a live URL into a brand-new workspace.
 *
 * Renders a trigger button that opens a focused modal owning the whole flow
 * (URL → capture → convert → new workspace → insert), driven through
 * `useMutation`. `importWebPage` composes several steps (not a single backend
 * proc), so it's a plain `mutationFn`, not an `orpc.*` util. The modal surfaces a
 * friendly error on rejection and gates navigation behind a warning summary so
 * the user SEES any fidelity losses before opening the editor. URLs without a
 * scheme are accepted (`stripe.com`) — `importWebPage` prepends `https://`.
 */
import { useRef, useState, type ReactNode } from 'react';
import { Globe, Loader2, X } from '@repo/ui-kit/icons';
import { useMutation } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { importWebPage } from '@/features/web-import/core/importWebPage';
import { captureErrorMessage } from '@/features/web-import/api/captureClient';
import { ImportWarningsSummary } from '@/shared/components/ImportWarningsSummary';
import type { WorkspaceLocation } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';

interface ImportFromWebButtonProps {
  /** Called with the new workspace id once the user proceeds. */
  onImported: (workspaceId: string) => void;
  location?: WorkspaceLocation;
  children?: ReactNode;
}

/** A completed-but-imperfect import the user hasn't navigated away from yet. */
interface PendingResult {
  workspaceId: string;
  warnings: string[];
  /** Release the held warm doc if the user abandons it (cancel) instead of opening it. */
  dispose: () => void;
}

// Capture has no real progress events, so cycle a few reassuring messages while
// it runs (it usually takes a few seconds).
const CAPTURE_STATUS_MESSAGES = [
  'Loading the page…',
  'Capturing layers…',
  'Building your design…',
];

/**
 * The in-progress capture status. Mounted ONLY while the import runs, so the
 * cycling interval is pure mount-setup / unmount-cleanup (no effect keyed on a
 * changing value) — its own local index resets every time it remounts.
 */
function CaptureStatus() {
  const [index, setIndex] = useState(0);
  useMountEffect(() => {
    const id = setInterval(
      () => setIndex((i) => (i + 1) % CAPTURE_STATUS_MESSAGES.length),
      1800,
    );
    return () => clearInterval(id);
  });
  return (
    <div className='flex items-center gap-2 text-section-label text-[var(--foreground-muted)]'>
      <Loader2 size={13} className='animate-spin' />
      <span>{CAPTURE_STATUS_MESSAGES[index]}</span>
    </div>
  );
}

export function ImportFromWebButton({
  onImported,
  location,
  children = 'Import from website',
}: ImportFromWebButtonProps) {
  const { catalog, mutationOptions } = useWorkspaceCatalog();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [pending, setPending] = useState<PendingResult | null>(null);
  const pendingRef = useRef<PendingResult | null>(null);
  const mountedRef = useRef(true);
  const importGenerationRef = useRef(0);

  const importMutation = useMutation({
    ...mutationOptions,
    mutationFn: (target: string) =>
      importWebPage(target, { catalog, location }),
  });
  const importing = importMutation.isPending;
  const error = importMutation.error
    ? captureErrorMessage(importMutation.error)
    : null;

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

  const handleClose = () => {
    if (importing) return; // never abandon a capture mid-flight
    // Abandoning a completed-but-not-opened import → release its held warm doc
    // (navigating instead releases it via the editor's handoff claim).
    importGenerationRef.current += 1;
    const abandoned = pendingRef.current;
    pendingRef.current = null;
    abandoned?.dispose();
    setOpen(false);
    setUrl('');
    setPending(null);
    importMutation.reset();
  };

  const handleImport = async () => {
    const trimmed = url.trim();
    if (!trimmed || importing) return;
    const importGeneration = ++importGenerationRef.current;
    const replaced = pendingRef.current;
    pendingRef.current = null;
    replaced?.dispose();
    setPending(null);
    importMutation.reset();

    try {
      const { workspaceId, warnings, dispose } =
        await importMutation.mutateAsync(trimmed);
      if (
        !mountedRef.current ||
        importGeneration !== importGenerationRef.current
      ) {
        dispose();
        return;
      }
      if (warnings.length > 0) {
        const result = { workspaceId, warnings, dispose };
        pendingRef.current = result;
        setPending(result);
      } else {
        onImported(workspaceId);
      }
    } catch {
      // TanStack owns the visible mutation error while mounted. After unmount,
      // the rejected result has no component state or warm handoff to release.
    }
  };

  const openPendingImport = () => {
    const selected = pendingRef.current;
    if (!selected) return;
    pendingRef.current = null;
    setPending(null);
    onImported(selected.workspaceId);
  };

  return (
    <>
      <button
        type='button'
        onClick={() => setOpen(true)}
        className='flex items-center gap-1.5 px-4 py-2 rounded-lg border border-foreground/10 text-title font-medium text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer'
      >
        <Globe size={15} />
        {children}
      </button>

      <Dialog
        open={open}
        onClose={handleClose}
        ariaLabel='Import from website'
        closeOnOutsideClick
        glass={false}
        className='w-[440px] max-w-[calc(100vw-2rem)] p-0'
      >
        <div className='flex items-center justify-between px-5 py-4 border-b border-[var(--panel-separator)]'>
          <div className='flex flex-col gap-0.5'>
            <span className='text-title font-semibold text-[var(--foreground)]'>
              Import from website
            </span>
            <span className='text-label text-[var(--foreground-muted)]'>
              Turn any live page into an editable design.
            </span>
          </div>
          <button
            type='button'
            onClick={handleClose}
            disabled={importing}
            aria-label='Close'
            className='p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors disabled:opacity-40'
          >
            <X size={15} />
          </button>
        </div>

        <div className='flex flex-col gap-3 px-5 py-4'>
          {!pending && (
            <div className='relative'>
              <Globe
                size={15}
                className='absolute left-3 top-1/2 -translate-y-1/2 text-[var(--foreground-muted)] pointer-events-none'
              />
              <input
                type='url'
                autoFocus
                value={url}
                disabled={importing}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleImport();
                }}
                placeholder='stripe.com'
                aria-label='Website URL'
                className='h-10 w-full pl-9 pr-3 rounded-lg text-title bg-[var(--panel-input-bg)] text-[var(--foreground)] placeholder:text-[var(--foreground-muted)] border border-transparent outline-none focus:border-[var(--primary)] transition-colors disabled:opacity-50'
              />
            </div>
          )}

          {importing && <CaptureStatus />}

          {error && (
            <div
              role='alert'
              className='p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-section-label text-red-400'
            >
              {error}
            </div>
          )}

          {pending && <ImportWarningsSummary warnings={pending.warnings} />}
        </div>

        <div className='flex items-center justify-end gap-2 px-5 py-4 border-t border-[var(--panel-separator)]'>
          <button
            type='button'
            onClick={handleClose}
            disabled={importing}
            className='h-8 px-3 rounded-lg text-section-label text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-40'
          >
            Cancel
          </button>
          {pending ? (
            <button
              type='button'
              onClick={openPendingImport}
              className='h-8 px-4 rounded-lg text-section-label font-medium bg-primary text-primary-foreground hover:bg-primary/90 transition-colors'
            >
              Open workspace
            </button>
          ) : (
            <button
              type='button'
              onClick={() => void handleImport()}
              disabled={importing || url.trim().length === 0}
              className='flex items-center gap-1.5 h-8 px-4 rounded-lg text-section-label font-medium bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40 transition-colors'
            >
              {importing && <Loader2 size={12} className='animate-spin' />}
              {importing ? 'Importing…' : 'Import'}
            </button>
          )}
        </div>
      </Dialog>
    </>
  );
}
