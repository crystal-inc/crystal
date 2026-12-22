import {
  CommittedWorkspaceRecovery,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
/**
 * Workspace collection action: import a live URL into a brand-new workspace.
 *
 * The modal takes the URL and creates the file, which opens at once; the page
 * is captured in the background and shown in the editor's top bar until it
 * lands. URLs without a scheme are accepted (`stripe.com`): `importWebPage`
 * prepends `https://`.
 */
import { useState, type ComponentType, type ReactNode, type Ref } from 'react';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { Globe, Loader2 } from '@repo/ui-kit/icons';
import { Button } from '@repo/ui-kit/buttons/Button';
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
  /** Replaces the default button that opens the dialog, e.g. with a home-screen tile. */
  Trigger?: ComponentType<WebImportTriggerProps>;
}

/** What a custom trigger wires onto its own button. */
export interface WebImportTriggerProps {
  readonly ref: Ref<HTMLButtonElement>;
  readonly disabled: boolean;
  readonly onClick: () => void;
}

// Capture has no real progress events, so cycle a few reassuring messages while
// it runs (it usually takes a few seconds).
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
  Trigger,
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
    publicSitesOnly,
  } = useImportWebPageMutation(location, origin, onImported, disabled);
  const error = failure ? captureErrorMessage(failure) : null;
  // Closing abandons an import in flight: it never opens, and a capture that
  // has not been saved yet creates no file.
  const handleClose = () => {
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
      {Trigger ? (
        <Trigger
          ref={triggerRef}
          disabled={disabled}
          onClick={() => setOpen(true)}
        />
      ) : (
        <Button
          icon={<Globe aria-hidden='true' size={15} />}
          disabled={disabled}
          ref={triggerRef}
          onClick={() => setOpen(true)}
        >
          {children}
        </Button>
      )}

      {open ? (
        <DashboardDialog
          title='Import from website'
          description={
            publicSitesOnly
              ? 'Crystal sends the URL to its servers. Use a public link without private information.'
              : 'Turn any live page into an editable design.'
          }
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

            <div className='flex flex-wrap items-center justify-end gap-2 pt-1'>
              <button
                type='button'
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
