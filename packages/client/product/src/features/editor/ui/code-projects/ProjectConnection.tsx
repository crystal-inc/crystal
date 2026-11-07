import { type ComponentProps, type ReactNode, useRef, useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { ArrowLeft, Folder, Github, Link, X } from '@repo/ui-kit/icons';
import type { WorkspaceDoc } from '@repo/workspace';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import type { WorkspaceProject } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import {
  projectSourceName,
  repositoryKey,
  sourceKey,
  type WorkspaceProjectSource,
} from '@/features/editor/core/code-projects/workspaceProjectSource';
import { useWorkspaceGithubPicker } from '@/features/editor/core/code-projects/useWorkspaceGithubPicker';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import { useGithubRepositoryPrefetch } from '@/features/github/queries/useGithubRepositoryPrefetch';
import { GithubRepositoryPicker } from '@/features/github/ui/GithubRepositoryPicker';
import { getClientHost } from '@/platform';

function sourceLabel(source: WorkspaceProjectSource) {
  switch (source.kind) {
    case 'folder':
      return { name: source.name, detail: source.directory, icon: Folder };
    case 'github':
      return {
        name: source.name,
        detail: `${source.owner}/${source.name}`,
        icon: Github,
      };
    case 'url': {
      const detail = source.url.replace(/^(\w+:\/\/)[^/]+@/, '$1');
      return {
        name: projectSourceName({ ...source, url: detail }),
        detail,
        icon: Link,
      };
    }
  }
}

function ProjectConnectionRow({
  name,
  detail,
  icon: Icon,
  children,
}: {
  name: string;
  detail: string;
  icon: typeof Folder;
  children?: ReactNode;
}) {
  return (
    <li className='flex min-h-11 items-center gap-2 border-b border-[var(--panel-separator)] px-2 py-1'>
      <Icon
        size={15}
        className='shrink-0 text-app-label-muted'
        aria-hidden='true'
      />
      <div className='min-w-0 flex-1'>
        <div className='truncate text-label font-medium'>{name}</div>
        <div
          className='truncate text-caption text-app-label-muted'
          title={detail}
        >
          {detail}
        </div>
      </div>
      {children}
    </li>
  );
}

/** The same connection flow is embedded in Code and hosted in a dialog from chat. */
export function ProjectConnection({
  document,
  batch,
  onChooseLocal,
  onClose,
  placement,
  initialSource = 'project',
}: {
  document: WorkspaceDoc;
  placement: 'pane' | 'dialog';
  initialSource?: 'project' | 'repository';
  batch?: {
    projects: readonly WorkspaceProject[];
    importing: readonly WorkspaceProjectSource[];
    enqueue(sources: readonly WorkspaceProjectSource[]): boolean;
  };
  onChooseLocal(): void;
  onClose(): void;
}) {
  useGithubRepositoryPrefetch();
  const [view, setView] = useState<
    'projects' | 'repository-root' | 'repository-add'
  >(initialSource === 'repository' ? 'repository-root' : 'projects');
  const github = view !== 'projects';
  const [draft, setDraft] = useState<readonly WorkspaceProjectSource[]>([]);
  const [picking, setPicking] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const auth = useOptionalAuthServices();
  const canConnectRepository =
    !!getClientHost().localAi?.repositories &&
    auth?.session.getSnapshot().status === 'authenticated';
  const projects = batch?.projects ?? [];
  const main = projects.find((project) => project.connected);
  const connectedProjects = main
    ? [main, ...projects.filter(({ id }) => id !== main.id)]
    : projects;
  const connectedKeys = new Set([
    ...projects.flatMap(({ directory, repositoryUrl }) => [
      `folder:${directory}`,
      ...(repositoryUrl ? [repositoryKey(repositoryUrl)] : []),
    ]),
    ...(batch?.importing.map(sourceKey) ?? []),
  ]);
  const isAdded = (source: WorkspaceProjectSource) => {
    const key = sourceKey(source);
    return (
      connectedKeys.has(key) || draft.some((entry) => sourceKey(entry) === key)
    );
  };

  function addSources(sources: readonly WorkspaceProjectSource[]) {
    setDraft((current) => {
      const keys = new Set(current.map(sourceKey));
      const next = [...current];
      for (const source of sources) {
        const key = sourceKey(source);
        if (connectedKeys.has(key) || keys.has(key)) continue;
        keys.add(key);
        next.push(source);
      }
      return next;
    });
  }

  async function pickFolders() {
    setPickerError(null);
    setPicking(true);
    try {
      const result = await getClientHost().files.pickFiles({
        kind: 'directory',
        selection: 'multiple',
      });
      if (getCurrentDoc() !== document || result.status === 'cancelled') return;
      if (result.status === 'failed')
        throw new Error('Folder selection failed');
      const folders = result.files.flatMap(({ kind, name, localReference }) =>
        kind === 'directory' && localReference
          ? [{ kind: 'folder' as const, name, directory: localReference.path }]
          : [],
      );
      if (!folders.length) throw new Error('No local folders selected');
      addSources(folders);
    } catch {
      setPickerError('The project folders couldn’t be selected.');
    } finally {
      setPicking(false);
    }
  }

  function close() {
    if (!picking) onClose();
  }

  const closeAction = (
    <Button
      ref={closeButton}
      variant='ghost'
      aria-label='Close'
      className={`${github ? '' : 'absolute right-3 top-3 '}w-[30px] px-0`}
      icon={<X size={15} aria-hidden='true' />}
      onClick={close}
      disabled={picking}
    />
  );

  const content = (
    <>
      {(github || placement === 'pane') && (
        <div className='mb-2 flex items-center justify-between'>
          <Button
            variant='ghost'
            icon={<ArrowLeft size={14} aria-hidden='true' />}
            disabled={picking}
            onClick={() => {
              if (view === 'repository-add') setView('projects');
              else close();
            }}
          >
            Back
          </Button>
          {placement === 'dialog' && closeAction}
        </div>
      )}
      {github ? (
        <GithubProjectSource
          document={document}
          onClose={onClose}
          batch={
            batch && {
              isAdded,
              onAdd: (sources) => {
                addSources(sources);
                setView('projects');
              },
            }
          }
        />
      ) : (
        <>
          {placement === 'dialog' && closeAction}
          <div className='mb-3 grid size-8 place-items-center rounded-lg bg-app-control-hover'>
            <Folder size={17} aria-hidden='true' />
          </div>
          <h2 className='text-title font-semibold text-foreground'>
            Connect project
          </h2>
          <p className='mt-1 text-section-label text-app-label-muted'>
            {batch
              ? canConnectRepository
                ? 'Add local folders or repositories to this workspace.'
                : 'Add local folders to this workspace.'
              : canConnectRepository
                ? 'Choose a local folder or a GitHub repository.'
                : 'Choose a folder on this computer.'}
          </p>
          {connectedProjects.length > 0 && (
            <div className='mt-3'>
              <h3 className='px-2 text-caption font-medium text-app-label-muted'>
                Connected projects
              </h3>
              <ul aria-label='Connected projects'>
                {connectedProjects.map(
                  ({ id, name, directory, repositoryUrl, connected }) => {
                    const icon = !repositoryUrl
                      ? Folder
                      : repositoryKey(repositoryUrl).startsWith(
                            'https://github.com/',
                          )
                        ? Github
                        : Link;
                    return (
                      <ProjectConnectionRow
                        key={id}
                        name={name}
                        detail={repositoryUrl ?? directory}
                        icon={icon}
                      >
                        {connected && (
                          <span className='shrink-0 text-caption text-app-label-muted'>
                            Main
                          </span>
                        )}
                      </ProjectConnectionRow>
                    );
                  },
                )}
              </ul>
            </div>
          )}
          {batch && draft.length > 0 && (
            <div className='mt-3'>
              {connectedProjects.length > 0 && (
                <h3 className='px-2 text-caption font-medium text-app-label-muted'>
                  Projects to connect
                </h3>
              )}
              <ul aria-label='Projects to connect'>
                {draft.map((source) => {
                  const key = sourceKey(source);
                  const { name, detail, icon } = sourceLabel(source);
                  return (
                    <ProjectConnectionRow
                      key={key}
                      name={name}
                      detail={detail}
                      icon={icon}
                    >
                      <Button
                        variant='ghost'
                        aria-label={`Remove ${name}`}
                        className='w-[30px] shrink-0 px-0'
                        icon={<X size={14} aria-hidden='true' />}
                        disabled={picking}
                        onClick={() =>
                          setDraft((current) =>
                            current.filter((entry) => sourceKey(entry) !== key),
                          )
                        }
                      />
                    </ProjectConnectionRow>
                  );
                })}
              </ul>
            </div>
          )}
          <div
            className={
              batch
                ? 'mt-2 flex flex-wrap gap-2'
                : 'mt-4 flex flex-wrap justify-end gap-2'
            }
          >
            <Button
              variant={batch ? 'ghost' : 'default'}
              icon={<Folder size={14} aria-hidden='true' />}
              disabled={picking}
              onClick={batch ? () => void pickFolders() : onChooseLocal}
            >
              {batch ? 'Add folder' : 'Choose folder'}
            </Button>
            {canConnectRepository ? (
              <Button
                variant={batch ? 'ghost' : 'primary'}
                icon={<Github size={14} aria-hidden='true' />}
                onClick={() => setView('repository-add')}
                disabled={picking}
              >
                {batch ? 'Add repository' : 'Connect repository'}
              </Button>
            ) : null}
          </div>
          {pickerError && (
            <p className='mt-2 text-label text-danger' role='alert'>
              {pickerError}
            </p>
          )}
          {batch && (
            <footer className='mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--panel-separator)] pt-3'>
              <span
                className='text-caption text-app-label-muted'
                aria-live='polite'
              >
                {draft.length === 1
                  ? '1 project to connect'
                  : `${draft.length} projects to connect`}
              </span>
              <Button
                variant='primary'
                disabled={!draft.length || picking}
                onClick={() => {
                  if (batch.enqueue(draft)) onClose();
                }}
              >
                {draft.length > 1
                  ? `Connect ${draft.length} projects`
                  : 'Connect project'}
              </Button>
            </footer>
          )}
        </>
      )}
    </>
  );
  const label = github
    ? batch
      ? 'Add repositories'
      : 'Connect a repository'
    : 'Connect project';
  return placement === 'dialog' ? (
    <Dialog
      open
      onClose={close}
      ariaLabel={label}
      initialFocus={closeButton}
      closeOnOutsideClick
      className={
        github
          ? 'max-h-[calc(100dvh-32px)] w-[min(452px,calc(100vw-32px))] overflow-auto p-4'
          : batch
            ? 'max-h-[calc(100dvh-32px)] w-[min(424px,calc(100vw-32px))] overflow-auto p-4'
            : 'w-[min(386px,calc(100vw-32px))] p-4'
      }
    >
      {content}
    </Dialog>
  ) : (
    <div
      className='pointer-events-auto absolute inset-0 overflow-auto rounded-xl px-6 pt-12 pb-56'
      style={{
        background: 'var(--code-preview-background, var(--app-surface-bg))',
      }}
    >
      <section
        aria-label={label}
        className='relative mx-auto w-full max-w-[420px]'
      >
        {content}
      </section>
    </div>
  );
}

function GithubProjectSource({
  document,
  batch,
  onClose,
}: {
  document: WorkspaceDoc;
  batch?: ComponentProps<typeof GithubRepositoryPicker>['batch'];
  onClose(): void;
}) {
  const picker = useWorkspaceGithubPicker({
    document,
    isActive: () => getCurrentDoc() === document,
    subscribeActivity: subscribeCurrentDoc,
    onImported: onClose,
  });
  return <GithubRepositoryPicker picker={picker} batch={batch} />;
}
