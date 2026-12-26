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
import { useState, type ComponentType, type Ref } from 'react';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { Globe, Loader2 } from '@repo/ui-kit/icons';
import { Button } from '@repo/ui-kit/buttons/Button';
import { SURFACE_BUTTON_CLASS } from '@/shared/app-shell/controls/surfaceButton';
import {
  DASHBOARD_PRIMARY_BUTTON_CLASS,
  DashboardDialog,
} from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
import { captureErrorMessage } from '@/features/web-import/api/captureClient';
import type { WorkspaceLocation } from '@repo/workspace';
import {
  useImportWebPageMutation,
  useWebImportAvailable,
} from '../mutations/useImportWebPageMutation';
import {
  FORM_FIELD_CLASS,
  FORM_LABEL_CLASS,
} from '@/shared/components/form/fields';

interface ImportFromWebButtonProps {
  /** Called with the new workspace id once the user proceeds. */
  onImported: (workspaceId: string) => void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
  /** The button that opens the dialog, in the clothes of where it stands. */
  Trigger: ComponentType<WebImportTriggerProps>;
}

/** What the trigger wires onto its own button. */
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
      <Trigger
        ref={triggerRef}
        disabled={disabled}
        onClick={() => setOpen(true)}
      />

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
                <span className={FORM_LABEL_CLASS}>Website</span>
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
                    className={`${FORM_FIELD_CLASS} pl-9`}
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
              >
                Cancel
              </button>
              {pending ? (
                <Button
                  variant='primary'
                  className={DASHBOARD_PRIMARY_BUTTON_CLASS}
                  disabled={disabled}
                  onClick={openPendingImport}
                >
                  Open file
                </Button>
              ) : (
                <Button
                  variant='primary'
                  className={DASHBOARD_PRIMARY_BUTTON_CLASS}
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
