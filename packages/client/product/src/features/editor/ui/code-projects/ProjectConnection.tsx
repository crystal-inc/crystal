import { type ReactNode, useRef, useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Tooltip } from '@repo/ui-kit/overlays';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { Folder, X } from '@repo/ui-kit/icons';
import type { WorkspaceDoc } from '@repo/workspace';
import type { WorkspaceProject } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import type { WorkspaceProjectFolder } from '@/features/editor/core/code-projects/workspaceProjectSource';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getClientHost } from '@/platform';

function ProjectRow({
  name,
  detail,
  children,
}: {
  name: string;
  detail: string;
  children?: ReactNode;
}) {
  return (
    <li className='flex min-h-11 items-center gap-2 border-b border-[var(--panel-separator)] py-1 pr-2'>
      <Folder
        size={15}
        className='shrink-0 text-app-label-muted'
        aria-hidden='true'
      />
      <div className='min-w-0 flex-1'>
        <div className='truncate text-label font-medium'>{name}</div>
        <Tooltip text={detail}>
          <div className='truncate text-caption text-app-label-muted'>
            {detail}
          </div>
        </Tooltip>
      </div>
      {children}
    </li>
  );
}

export function ProjectConnection({
  document,
  projects,
  importing,
  enqueue,
  onClose,
}: {
  document: WorkspaceDoc;
  projects: readonly WorkspaceProject[];
  importing: readonly WorkspaceProjectFolder[];
  enqueue(folders: readonly WorkspaceProjectFolder[]): boolean;
  onClose(): void;
}) {
  const [draft, setDraft] = useState<readonly WorkspaceProjectFolder[]>([]);
  const [picking, setPicking] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const main = projects.find((project) => project.connected);
  const connected = main
    ? [main, ...projects.filter(({ id }) => id !== main.id)]
    : projects;
  const registered = new Set(
    [...projects, ...importing].map(({ directory }) => directory),
  );
  const pending = draft.filter(({ directory }) => !registered.has(directory));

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
      setDraft((current) => {
        const unique = new Map(
          current.map((folder) => [folder.directory, folder]),
        );
        for (const folder of folders)
          if (!registered.has(folder.directory))
            unique.set(folder.directory, folder);
        return [...unique.values()];
      });
    } catch {
      if (getCurrentDoc() === document)
        setPickerError('The project folders couldn’t be selected.');
    } finally {
      setPicking(false);
    }
  }

  return (
    <Dialog
      open
      onClose={() => {
        if (!picking) onClose();
      }}
      ariaLabel='Connect project'
      initialFocus={closeButton}
      closeOnOutsideClick
      className='max-h-[calc(100dvh-32px)] w-[min(424px,calc(100vw-32px))] overflow-auto p-4'
    >
      <Button
        ref={closeButton}
        variant='ghost'
        aria-label='Close'
        className='absolute right-3 top-3 w-[30px] px-0'
        icon={<X size={15} aria-hidden='true' />}
        disabled={picking}
        onClick={onClose}
      />
      <div className='mb-3 grid size-8 place-items-center rounded-lg bg-app-control-hover'>
        <Folder size={17} aria-hidden='true' />
      </div>
      <h2 className='text-title font-semibold text-foreground'>
        Connect project
      </h2>
      <p className='mt-1 text-section-label text-app-label-muted'>
        Add folders from this computer.
      </p>
      {connected.length > 0 && (
        <ul className='mt-3' aria-label='Connected projects'>
          {connected.map(({ id, name, directory, connected }) => (
            <ProjectRow key={id} name={name} detail={directory}>
              {connected && (
                <span className='shrink-0 text-caption text-app-label-muted'>
                  Main
                </span>
              )}
            </ProjectRow>
          ))}
        </ul>
      )}
      {pending.length > 0 && (
        <div className='mt-3'>
          {connected.length > 0 && (
            <h3 className='px-2 text-caption font-medium text-app-label-muted'>
              Projects to connect
            </h3>
          )}
          <ul aria-label='Projects to connect'>
            {pending.map(({ directory, name }) => (
              <ProjectRow key={directory} name={name} detail={directory}>
                <Button
                  variant='ghost'
                  aria-label={`Remove ${name}`}
                  className='w-[30px] shrink-0 px-0'
                  icon={<X size={14} aria-hidden='true' />}
                  disabled={picking}
                  onClick={() =>
                    setDraft((current) =>
                      current.filter(
                        (folder) => folder.directory !== directory,
                      ),
                    )
                  }
                />
              </ProjectRow>
            ))}
          </ul>
        </div>
      )}
      <Button
        variant='ghost'
        className='mt-2 gap-2 pl-0'
        icon={<Folder size={15} aria-hidden='true' />}
        disabled={picking}
        onClick={() => void pickFolders()}
      >
        Add folder
      </Button>
      {pickerError && (
        <p className='mt-2 text-label text-danger' role='alert'>
          {pickerError}
        </p>
      )}
      <footer className='mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--panel-separator)] pt-3'>
        <span className='text-caption text-app-label-muted' aria-live='polite'>
          {pending.length === 1
            ? '1 project to connect'
            : `${pending.length} projects to connect`}
        </span>
        <Button
          variant='primary'
          disabled={!pending.length || picking}
          onClick={() => {
            if (enqueue(pending)) onClose();
          }}
        >
          {pending.length > 1
            ? `Connect ${pending.length} projects`
            : 'Connect project'}
        </Button>
      </footer>
    </Dialog>
  );
}
