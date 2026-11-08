import {
  CommittedWorkspaceRecovery,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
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
import { useState, type ReactNode } from 'react';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { Globe, Loader2 } from '@repo/ui-kit/icons';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useMountEffect } from '@repo/shared/react';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import {
  DASHBOARD_FIELD_CLASS,
  DASHBOARD_FIELD_LABEL_CLASS,
  DASHBOARD_PRIMARY_BUTTON_CLASS,
  DASHBOARD_PRIMARY_BUTTON_STYLE,
  DashboardDialog,
} from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
import { captureErrorMessage } from '@/features/web-import/api/captureClient';
import { ImportWarningsSummary } from '@/shared/components/ImportWarningsSummary';
import type { WorkspaceLocation } from '@repo/workspace';
import {
  useImportWebPageMutation,
  useWebImportAvailable,
} from '../mutations/useImportWebPageMutation';

interface ImportFromWebButtonProps {
  /** Called with the new workspace id once the user proceeds. */
  onImported: (workspaceId: string) => void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
  children?: ReactNode;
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
    <div className='flex items-center gap-2 text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
      <Loader2 size={13} className='animate-spin' />
      <span>{CAPTURE_STATUS_MESSAGES[index]}</span>
    </div>
  );
}

export function ImportFromWebButton(props: ImportFromWebButtonProps) {
  return useWebImportAvailable() ? (
    <AvailableImportFromWebButton {...props} />
  ) : null;
}
function AvailableImportFromWebButton({
  onImported,
  location,
  origin,
  disabled = false,
  children = 'Import from website',
}: ImportFromWebButtonProps) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const {
    begin,
    run,
    pending,
    incomplete,
    busy: importing,
    error: failure,
    accept: openPendingImport,
    discardPending,
    another,
    triggerRef,
  } = useImportWebPageMutation(location, origin, onImported, disabled);
  const error = failure ? captureErrorMessage(failure) : null;
  const handleClose = () => {
    if (importing) return;
    discardPending();
    setOpen(false);
    setUrl('');
  };
  const handleImport = async () => {
    const trimmed = url.trim();
    if (!trimmed) return;
    const attempt = begin();
    if (!attempt) return;
    await run(attempt, trimmed);
  };

  return (
    <>
      {/* The shared Button, not a hand-rolled one: this sits beside Import .fig
          in a collection toolbar, so it takes the same h-7 / rounded-md metrics
          rather than carrying its own taller, rounder shape. */}
      <Button
        icon={<Globe aria-hidden='true' size={15} />}
        disabled={disabled}
        ref={triggerRef}
        onClick={() => setOpen(true)}
      >
        {children}
      </Button>

      {open ? (
        <DashboardDialog
          title='Import from website'
          description='Turn any live page into an editable design.'
          busy={importing}
          onClose={handleClose}
        >
          <form
            className='flex flex-col gap-4'
            onSubmit={(event) => event.preventDefault()}
          >
            {!pending ? (
              <label className='flex flex-col gap-2'>
                <span className={DASHBOARD_FIELD_LABEL_CLASS}>Website</span>
                <span className='relative flex'>
                  <Globe
                    aria-hidden='true'
                    size={16}
                    strokeWidth={1.5}
                    className='pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dashboard-text-tertiary)]'
                  />
                  <input
                    type='url'
                    autoFocus
                    value={url}
                    disabled={importing}
                    onChange={(event) => setUrl(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void handleImport();
                    }}
                    placeholder='stripe.com'
                    aria-label='Website URL'
                    className={`${DASHBOARD_FIELD_CLASS} pl-9`}
                  />
                </span>
              </label>
            ) : null}

            {importing ? <CaptureStatus /> : null}

            {incomplete ? (
              <CommittedWorkspaceRecovery
                error={incomplete}
                anotherLabel='Import another file'
                onAnother={another}
              />
            ) : null}
            {error && !incomplete ? (
              <InlineNotice appearance='surface' severity='error'>
                {error}
              </InlineNotice>
            ) : null}

            {pending ? (
              <ImportWarningsSummary warnings={pending.warnings} />
            ) : null}

            <div className='flex flex-wrap items-center justify-end gap-2 pt-1'>
              <button
                type='button'
                disabled={importing}
                onClick={handleClose}
                className={SURFACE_BUTTON_CLASS}
                style={SURFACE_BUTTON_STYLE}
              >
                Cancel
              </button>
              {pending ? (
                <Button
                  variant='primary'
                  className={DASHBOARD_PRIMARY_BUTTON_CLASS}
                  style={DASHBOARD_PRIMARY_BUTTON_STYLE}
                  disabled={disabled}
                  onClick={openPendingImport}
                >
                  Open file
                </Button>
              ) : (
                <Button
                  variant='primary'
                  className={DASHBOARD_PRIMARY_BUTTON_CLASS}
                  style={DASHBOARD_PRIMARY_BUTTON_STYLE}
                  onClick={() => void handleImport()}
                  icon={
                    importing ? (
                      <Loader2
                        aria-hidden='true'
                        size={12}
                        className='animate-spin'
                      />
                    ) : undefined
                  }
                  disabled={
                    disabled ||
                    importing ||
                    !!incomplete ||
                    url.trim().length === 0
                  }
                >
                  {importing ? 'Importing…' : 'Import'}
                </Button>
              )}
            </div>
          </form>
        </DashboardDialog>
      ) : null}
    </>
  );
}
