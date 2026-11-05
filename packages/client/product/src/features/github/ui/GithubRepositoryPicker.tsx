import { useId } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Select } from '@repo/ui-kit/inputs/Select';
import { FormDialogHeader } from '@/features/workspace-dashboard/shared/form-dialog/components/Header';
import { FormDialogBody } from '@/features/workspace-dashboard/shared/form-dialog/components/Body';
import { FormDialogFooter } from '@/features/workspace-dashboard/shared/form-dialog/components/Footer';
import type { GithubRepositoryPicker as Picker } from '../core/githubRepositoryPicker';
import { useGithubPickerSnapshot } from '../core/useGithubPickerSnapshot';
import './githubRepositoryPicker.css';

export function GithubRepositoryPicker({
  picker,
  onClose,
}: {
  picker: Picker;
  onClose(): void;
}) {
  const state = useGithubPickerSnapshot(picker);
  const group = useId();
  const repositories = picker.visibleRepositories();
  const owners = [
    ...new Set(state.repositories.map((repository) => repository.owner)),
  ];
  const selected = state.repositories.find(
    (repository) => repository.id === state.selectedId,
  );
  const busy = ['loading', 'preparing', 'authorizing', 'opening'].includes(
    state.phase,
  );
  const canOpen =
    !busy &&
    (state.tab === 'url'
      ? state.url.trim().length > 0
      : !!selected && state.phase === 'ready');
  function close() {
    picker.dispose();
    onClose();
  }
  const showFooter = ![
    'preparing',
    'authorizing',
    'opening',
    'opened',
  ].includes(state.phase);
  const progress =
    state.progress?.phase === 'downloading' ? state.progress : null;
  return (
    <div className='github-project-source pointer-events-auto absolute inset-0 flex overflow-auto rounded-xl bg-app-surface p-6 pb-56'>
      <section
        className='github-project-source__picker'
        aria-label='Connect a repository'
      >
        <FormDialogHeader
          title={
            state.account && state.tab === 'github' && state.phase === 'ready'
              ? 'Choose a repository'
              : 'Connect a repository'
          }
          closeDisabled={false}
          onClose={close}
        />
        <FormDialogBody className='github-project-source__body'>
          <div
            className='github-project-source__tabs'
            aria-label='Repository source'
          >
            <Button
              variant={state.tab === 'github' ? 'default' : 'ghost'}
              aria-pressed={state.tab === 'github'}
              onClick={() => picker.setTab('github')}
            >
              GitHub
            </Button>
            <Button
              variant={state.tab === 'url' ? 'default' : 'ghost'}
              aria-pressed={state.tab === 'url'}
              onClick={() => picker.setTab('url')}
            >
              Repository URL
            </Button>
          </div>
          {state.phase === 'preparing' ? (
            <div className='github-project-source__state' role='status'>
              <h3 className='text-title font-medium'>
                {state.progress?.tool === 'github'
                  ? 'Preparing GitHub…'
                  : 'Preparing your project…'}
              </h3>
              <p className='text-label text-app-label-muted'>
                A one-time setup on this computer.
              </p>
              <progress
                className='github-project-source__progress'
                aria-label='Tool preparation'
                {...(progress
                  ? { value: progress.receivedBytes, max: progress.totalBytes }
                  : {})}
              />
              <p className='text-caption text-app-label-muted'>
                {state.progress?.phase === 'verifying'
                  ? 'Checking the download…'
                  : state.progress?.tool === 'git'
                    ? 'Getting Git ready…'
                    : 'Setting up the connection…'}
              </p>
            </div>
          ) : state.phase === 'authorizing' ? (
            <div className='github-project-source__state' role='status'>
              <h3 className='text-title font-medium'>
                {state.authorization
                  ? 'Finish connecting in your browser'
                  : 'Connecting GitHub…'}
              </h3>
              {state.authorization && (
                <>
                  <p className='text-label text-app-label-muted'>
                    Enter this code on GitHub to connect your account.
                  </p>
                  <div className='github-project-source__code'>
                    <span>{state.authorization.userCode}</span>
                    <Button
                      variant='ghost'
                      onClick={() => void picker.copyCode()}
                    >
                      {state.copiedCode ? 'Copied' : 'Copy code'}
                    </Button>
                  </div>
                  <Button
                    variant='primary'
                    onClick={() => void picker.openAuthorization()}
                  >
                    Open GitHub
                  </Button>
                  <p className='text-caption text-app-label-muted'>
                    Waiting for you to finish on GitHub…
                  </p>
                </>
              )}
            </div>
          ) : state.phase === 'opening' || state.phase === 'opened' ? (
            <div className='github-project-source__state' role='status'>
              <h3 className='text-title font-medium'>
                {state.phase === 'opened'
                  ? 'Your project is ready'
                  : 'Opening repository…'}
              </h3>
              <p className='text-label text-app-label-muted'>
                {state.projectName}
              </p>
              <p className='text-label text-app-label-muted'>
                {state.phase === 'opened'
                  ? 'Ask Crystal to set up the preview or make a change.'
                  : 'Downloading the code to this computer.'}
              </p>
              {state.phase === 'opening' && (
                <progress
                  className='github-project-source__progress'
                  aria-label='Repository download'
                />
              )}
            </div>
          ) : state.tab === 'url' ? (
            <div className='github-project-source__state'>
              <p className='text-label text-app-label-muted'>
                GitHub, GitLab, Bitbucket, or your own server.
              </p>
              <label htmlFor={`${group}-url`} className='text-label'>
                Repository URL
              </label>
              <input
                className='github-project-source__url'
                id={`${group}-url`}
                value={state.url}
                onChange={(event) => picker.setUrl(event.target.value)}
                placeholder='https://github.com/owner/repository.git'
                spellCheck={false}
              />
              <p className='text-caption text-app-label-muted'>
                Private repositories use this computer’s Git access.
              </p>
            </div>
          ) : state.phase === 'loading' ? (
            <p role='status' className='text-label text-app-label-muted'>
              Loading repositories…
            </p>
          ) : state.phase === 'unavailable' ? (
            <p className='text-label text-app-label-muted'>
              Open the desktop app to connect a repository.
            </p>
          ) : !state.account ? (
            <div className='github-project-source__state'>
              <h3 className='text-title font-medium'>Connect GitHub</h3>
              <p className='text-label text-app-label-muted'>
                Browse your repositories and open a project locally.
              </p>
              <Button variant='primary' onClick={() => void picker.connect()}>
                Continue with GitHub
              </Button>
              <p className='text-caption text-app-label-muted'>
                Crystal will prepare the connection for you.
              </p>
            </div>
          ) : (
            <>
              <div className='github-project-source__connection text-label'>
                <span>GitHub · @{state.account.login}</span>
                <Button variant='ghost' onClick={() => void picker.connect()}>
                  Change account
                </Button>
              </div>
              <p className='text-label text-app-label-muted'>
                Choose a repository to open on this computer.
              </p>
              <div className='github-project-source__filters'>
                <input
                  aria-label='Search repositories'
                  type='search'
                  placeholder='Search repositories…'
                  value={state.query}
                  onChange={(event) => picker.setQuery(event.target.value)}
                />
                {owners.length > 1 && (
                  <Select
                    aria-label='Repository owner'
                    appearance='plain'
                    selectionLabel='option'
                    menuSurface='floating'
                    menuMinWidth={280}
                    value={state.accountFilter}
                    onChange={(value) => picker.setAccount(value)}
                    options={[
                      { value: 'all', label: 'All owners' },
                      ...owners.map((value) => ({ value, label: value })),
                    ]}
                  />
                )}
              </div>
              <fieldset className='github-project-source__repositories'>
                <legend className='sr-only'>Repository</legend>
                {repositories.map((repository) => (
                  <label
                    className='github-project-source__repository cursor-interaction'
                    key={repository.id}
                  >
                    <input
                      type='radio'
                      name={group}
                      checked={state.selectedId === repository.id}
                      onChange={() => picker.select(repository.id)}
                    />
                    <span>
                      <strong className='text-label font-medium'>
                        {repository.name}
                      </strong>
                      <small className='text-caption text-app-label-muted'>
                        {repository.owner}
                      </small>
                    </span>
                    <small className='text-caption text-app-label-muted'>
                      {repository.private ? 'Private' : 'Public'}
                    </small>
                  </label>
                ))}
                {!repositories.length && (
                  <div className='github-project-source__empty'>
                    <p className='text-label'>No matching repositories</p>
                    <p className='text-caption text-app-label-muted'>
                      Try another name or check access on GitHub.
                    </p>
                    <Button
                      variant='ghost'
                      onClick={() => {
                        picker.setQuery('');
                        picker.setAccount('all');
                      }}
                    >
                      Clear filters
                    </Button>
                  </div>
                )}
              </fieldset>
              <div className='github-project-source__access text-caption text-app-label-muted'>
                <span>Missing a repository?</span>
                <Button variant='ghost' onClick={() => void picker.refresh()}>
                  Refresh repositories
                </Button>
              </div>
            </>
          )}
          {state.error && (
            <p role='alert' className='text-label text-danger'>
              {state.error}
            </p>
          )}
        </FormDialogBody>
        <FormDialogFooter className='github-project-source__footer'>
          <span className='github-project-source__selection text-caption text-app-label-muted'>
            {state.tab === 'github' && state.phase === 'ready'
              ? selected?.fullName
              : null}
          </span>
          <Button variant='ghost' onClick={close}>
            {state.phase === 'opened' ? 'Close' : 'Cancel'}
          </Button>
          {showFooter && (
            <Button
              variant='primary'
              disabled={!canOpen}
              onClick={() => void picker.openSelected()}
            >
              Open repository
            </Button>
          )}
        </FormDialogFooter>
      </section>
    </div>
  );
}
