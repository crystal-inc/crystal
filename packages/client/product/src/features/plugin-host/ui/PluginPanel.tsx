import { useState, type FormEvent } from 'react';
import { FileUp, Link, Play, ShieldOff, Trash2, X } from '@repo/ui-kit/icons';
import { Button } from '@repo/ui-kit/buttons/Button';
import { notify } from '@repo/ui-kit/feedback/notify';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import {
  PluginPanelProvider,
  usePluginPanel,
} from './context/PluginPanelContext';
import { PluginIframe } from './PluginIframe';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';

function InstallConfirmation() {
  const { state, actions } = usePluginPanel();
  const request = state.pendingInstall;
  if (!request) return null;
  const source =
    request.provenance.kind === 'local-file'
      ? request.provenance.fileName
      : request.provenance.sourceUrl;

  return (
    <section
      role='dialog'
      aria-label={`Install ${request.pluginId}`}
      className='rounded-lg border border-border p-3'
    >
      <div className='flex flex-col gap-1 text-label text-foreground-secondary'>
        <strong className='text-foreground'>Confirm plugin installation</strong>
        <span>
          {request.pluginId} · {request.version}
        </span>
        <span className='break-all'>Source: {source}</span>
        <span className='break-all'>SHA-256: {request.digest}</span>
        <span>Trust: {request.trust.status}</span>
        <span>
          Added permissions: {request.addedPermissions.join(', ') || 'None'}
        </span>
        <span>
          Removed permissions: {request.removedPermissions.join(', ') || 'None'}
        </span>
        <span>
          Added network origins:{' '}
          {request.addedNetworkOrigins.join(', ') || 'None'}
        </span>
        <span>
          Removed network origins:{' '}
          {request.removedNetworkOrigins.join(', ') || 'None'}
        </span>
      </div>
      <div className='mt-2 flex justify-end gap-2'>
        <Button
          variant='ghost'
          onClick={() => actions.answerInstallConfirmation(false)}
        >
          Cancel
        </Button>
        <Button
          variant='primary'
          onClick={() => actions.answerInstallConfirmation(true)}
        >
          Install
        </Button>
      </div>
    </section>
  );
}

function PluginPanelRoot() {
  const { state, actions, meta } = usePluginPanel();
  const [sourceUrl, setSourceUrl] = useState('');

  const installFromUrl = (event: FormEvent): void => {
    event.preventDefault();
    if (sourceUrl.trim() !== '') actions.installHttps(sourceUrl.trim());
  };

  const installLocalPlugin = async (): Promise<void> => {
    try {
      const files = await pickFilesWithFeedback({
        selection: 'single',
        filters: [
          {
            label: 'Crystal plugin',
            extensions: ['crystal-plugin', 'zip'],
            mediaTypes: ['application/zip'],
          },
        ],
      });
      if (!files) return;
      actions.installLocal(await files[0].toFile());
    } catch (error) {
      console.error('Local plugin selection failed', error);
      notify('Could not read the selected plugin file.', { severity: 'error' });
    }
  };

  return (
    <div className='flex flex-1 min-h-0 flex-col gap-3 p-3'>
      {state.issue && (
        <InlineNotice
          appearance='surface'
          severity={state.issue.kind === 'unavailable' ? 'warning' : 'error'}
        >
          {state.issue.message}
        </InlineNotice>
      )}

      <InstallConfirmation />

      {state.catalogStatus === 'loading' && (
        <InlineNotice appearance='plain' severity='info'>
          Loading plugins…
        </InlineNotice>
      )}
      {state.catalogStatus === 'ready' && state.plugins.length === 0 && (
        <p className='text-label text-foreground-muted'>
          No plugins installed.
        </p>
      )}

      <ul className='flex flex-col gap-1'>
        {state.plugins.map((entry) => {
          const running = meta.isRunning(entry.id);
          const hasGrants =
            entry.grantedPermissions.length > 0 ||
            entry.grantedNetworkOrigins.length > 0;
          return (
            <li
              key={entry.id}
              className='flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-foreground/10'
            >
              <span className='flex min-w-0 flex-1 flex-col'>
                <span className='truncate text-section-label text-foreground'>
                  {entry.name}
                </span>
                <span className='text-label text-foreground-muted'>
                  {entry.version}
                </span>
                {!hasGrants && (
                  <span className='text-label text-foreground-muted'>
                    Access revoked
                  </span>
                )}
              </span>
              {running ? (
                <Button
                  variant='ghost'
                  icon={<X size={12} />}
                  onClick={actions.close}
                  aria-label={`Close ${entry.name}`}
                >
                  Close
                </Button>
              ) : (
                <Button
                  variant='primary'
                  icon={<Play size={12} />}
                  onClick={() => actions.run(entry)}
                  aria-label={`Run ${entry.name}`}
                >
                  Run
                </Button>
              )}
              {hasGrants && (
                <Button
                  variant='ghost'
                  icon={<ShieldOff size={12} />}
                  onClick={() => actions.revokeAll(entry)}
                  disabled={state.pendingInstall !== null}
                  aria-label={`Revoke access for ${entry.name}`}
                />
              )}
              <Button
                variant='ghost'
                icon={<Trash2 size={12} />}
                onClick={() => actions.remove(entry)}
                disabled={running || state.pendingInstall !== null}
                aria-label={`Remove ${entry.name}`}
              />
            </li>
          );
        })}
      </ul>

      <div className='flex flex-col gap-2 border-t border-border pt-3'>
        <Button
          variant='default'
          icon={<FileUp size={12} />}
          disabled={state.pendingInstall !== null}
          onClick={() => void installLocalPlugin()}
        >
          Install local plugin
        </Button>
        <form className='flex gap-1' onSubmit={installFromUrl}>
          <input
            type='url'
            required
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.currentTarget.value)}
            placeholder='https://…'
            aria-label='Plugin HTTPS URL'
            disabled={state.pendingInstall !== null}
            className='h-7 min-w-0 flex-1 rounded-md border border-border bg-[var(--panel-input-bg)] px-2 text-label text-foreground'
          />
          <Button
            variant='default'
            icon={<Link size={12} />}
            type='submit'
            disabled={state.pendingInstall !== null}
            aria-label='Install plugin from URL'
          />
        </form>
      </div>

      {state.ui && state.runtime?.state === 'running' && (
        <div className='overflow-hidden rounded-lg border border-border'>
          <PluginIframe />
        </div>
      )}
    </div>
  );
}

export const PluginPanel = {
  Provider: PluginPanelProvider,
  Root: PluginPanelRoot,
} as const;
