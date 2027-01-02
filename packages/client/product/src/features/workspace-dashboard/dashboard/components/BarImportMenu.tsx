import { useRef, useState } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { Download } from '@repo/ui-kit/icons';
import {
  MENU_LABEL_CLASS_NAME,
  MENU_NOTE_CLASS_NAME,
  MenuCard,
} from '@repo/ui-kit/overlays';
import type { WorkspaceLocation } from '@repo/workspace';
import {
  type ResourceOrigin,
  useCatalogNavigation,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useCrystalImport } from '@/features/crystal-file';
import { WorkspaceImportActions } from '../../workspace-collection/WorkspaceImportActions';
import { TitlebarTextButton } from '@/shared/app-shell/controls/TitlebarTextButton';
import { APP_SHELL_FOREGROUND_Z_INDEX } from '@/shared/app-shell/metrics';

/** Where an import lands, when not in the person's Drafts: an open project, by name. */
export interface ImportTarget {
  readonly location: WorkspaceLocation;
  readonly origin?: ResourceOrigin;
  readonly label: string;
  /** False when this account may not add files there: the menu then says so instead. */
  readonly allowed?: boolean;
  readonly disabled?: boolean;
}

/**
 * "Import" in the bar: one button that opens every format a new file can come from, into the
 * person's Drafts or into `target`; the same importers everywhere, gathered behind one entry so
 * the bar keeps a single secondary action.
 */
export function DashboardImportMenu({ target }: { target?: ImportTarget }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // Closing hides the menu, never unmounts it: an importer's picker or dialog outlives it.
  // An importer's inline outcome (`data-import-outcome`) keeps it open; .fig, .crystal and web show theirs elsewhere.
  const holdsOutcome = () =>
    root.current?.querySelector('[data-import-outcome]') != null;
  useWindowEvent(
    'pointerdown',
    (event) => {
      if (root.current?.contains(event.target as Node) || holdsOutcome())
        return;
      setOpen(false);
    },
    open,
  );
  useWindowEvent(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && !holdsOutcome()) setOpen(false);
    },
    open,
  );
  return (
    <div ref={root} className='relative'>
      <TitlebarTextButton
        icon={Download}
        aria-haspopup='dialog'
        aria-expanded={open}
        // A project says where its files go.
        aria-label={target ? `Import into ${target.label}` : undefined}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      >
        Import
      </TitlebarTextButton>
      <div
        role='dialog'
        aria-label='Import a file'
        hidden={!open}
        className='absolute top-full right-0 mt-1.5'
        // Over the edge of the container it hangs onto.
        style={{ zIndex: APP_SHELL_FOREGROUND_Z_INDEX + 1 }}
      >
        <MenuCard className='min-w-48'>
          <TargetImports target={target} />
        </MenuCard>
      </div>
    </div>
  );
}

/**
 * The import menu itself, anchored to whatever opened it: the bar's Import button or the home
 * screen's import action. `web={false}` leaves web import out where it has an entry of its own.
 */
export function ImportMenuPopover({
  anchor,
  target,
  web = true,
  onClose,
}: {
  anchor: HTMLElement;
  target?: ImportTarget;
  web?: boolean;
  onClose: () => void;
}) {
  return (
    <Popover
      aria-label='Import a file'
      anchor={anchor}
      placement='bottom-end'
      gap={6}
      className='min-w-48'
      onClose={onClose}
    >
      <TargetImports target={target} web={web} />
    </Popover>
  );
}

/**
 * Where an import lands (`target`, else the person's Drafts) and how its new file is opened:
 * shared by the import menu and the home screen's web import.
 */
export function useImportDestination(target?: ImportTarget) {
  const { identity } = useWorkspaceCatalog();
  const resolved: ImportTarget = target ?? {
    location: { kind: 'draft', userId: identity.userId },
    label: 'Drafts',
  };
  // Catalog navigation carries a local file's library, without which Free has no editor route.
  const { navigate } = useCatalogNavigation();
  const { origin } = resolved;
  const openEditor = (workspaceId: string) =>
    navigate({
      screen: 'editor',
      workspaceId,
      ...(origin?.linkId ? { linkId: origin.linkId } : {}),
    });
  return { target: resolved, openEditor };
}

function TargetImports({
  target: given,
  web = true,
}: {
  target?: ImportTarget;
  web?: boolean;
}) {
  const { target, openEditor } = useImportDestination(given);
  const { location, origin } = target;
  const crystalImport = useCrystalImport(
    location,
    openEditor,
    origin,
    target.disabled,
  );
  return (
    <>
      {target.allowed === false ? (
        <p className={MENU_NOTE_CLASS_NAME}>
          Ask a project admin for access to add files here.
        </p>
      ) : (
        <>
          <p className={MENU_LABEL_CLASS_NAME}>Import from</p>
          <WorkspaceImportActions
            location={location}
            origin={origin}
            disabled={target.disabled}
            crystalImport={crystalImport}
            onImported={openEditor}
            web={web}
          />
        </>
      )}
    </>
  );
}
