import { useRef, useState } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { Download } from '@repo/ui-kit/icons';
import type { WorkspaceLocation } from '@repo/workspace';
import {
  type ResourceOrigin,
  useCatalogNavigation,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useCrystalImport } from '@/features/crystal-file';
import { WorkspaceImportActions } from '../../workspace-collection/WorkspaceImportActions';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';

/** `bg.raised` with the raised shadow, in the dashboard's design. */
const MENU_SURFACE_STYLE = {
  background: 'var(--dashboard-raised)',
  boxShadow: 'var(--dashboard-shadow-raised)',
} as const;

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
 * person's Drafts or into `target` — the same importers everywhere, gathered behind one entry so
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
      <button
        type='button'
        aria-haspopup='dialog'
        aria-expanded={open}
        // A project says where its files go, as the menu's heading does.
        aria-label={target ? `Import into ${target.label}` : undefined}
        className={SURFACE_BUTTON_CLASS}
        style={SURFACE_BUTTON_STYLE}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      >
        <Download aria-hidden='true' size={16} strokeWidth={1.5} />
        Import
      </button>
      <div
        role='dialog'
        aria-label='Import a file'
        hidden={!open}
        className='dashboard-surface absolute top-full right-0 z-50 mt-1.5 min-w-48 rounded-[12px] p-1'
        style={MENU_SURFACE_STYLE}
      >
        <TargetImports target={target} />
      </div>
    </div>
  );
}

/**
 * The import menu itself, anchored to whatever opened it: the bar's Import button or the home
 * screen's import tile. `web={false}` leaves web import out where it has an entry of its own.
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
      surface='bare'
      // The card is the popover itself, and it must not scroll: a scroll
      // container's layer is not clipped to its radius, so a rounded, shadowed
      // card would show square grey corners.
      scroll='none'
      className='dashboard-surface min-w-48 rounded-[12px] p-1'
      surfaceStyle={MENU_SURFACE_STYLE}
      onClose={onClose}
    >
      <TargetImports target={target} web={web} />
    </Popover>
  );
}

/**
 * Where an import lands (`target`, else the person's Drafts) and how its new file is opened —
 * shared by the import menu and the home screen's web-import tile.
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
  // A menu in the dashboard's design (it renders in a portal, so it carries the
  // dashboard's token scope itself): `bg.raised`, `radius.xl`, the raised
  // shadow, 4px padding; rows 32px, `radius.lg` (the Import button's), 13/400, transparent until
  // hovered. The importers are buttons of their own, restyled here as rows.
  return (
    <div
      className={[
        'flex flex-col items-stretch gap-0.5',
        '[&_button]:h-8! [&_button]:w-full [&_button]:justify-start [&_button]:gap-2 [&_button]:rounded-[8px]! [&_button]:bg-transparent! [&_button]:px-2! [&_button]:text-[13px]! [&_button]:font-normal! [&_button]:text-[var(--dashboard-text)]!',
        '[&_button:hover]:bg-[var(--dashboard-hover)]! [&_button:focus-visible]:bg-[var(--dashboard-hover)]! [&_button_svg]:text-[var(--dashboard-text-tertiary)]',
      ].join(' ')}
    >
      <p className='flex h-6 items-center px-2 text-[11px] font-medium leading-4 text-[var(--dashboard-text-tertiary)]'>
        Into {target.label}
      </p>
      {target.allowed === false ? (
        <p className='px-2 py-1.5 text-[13px] leading-5 text-[var(--dashboard-text-tertiary)]'>
          Ask a project admin for access to add files here.
        </p>
      ) : (
        <WorkspaceImportActions
          location={location}
          origin={origin}
          disabled={target.disabled}
          crystalImport={crystalImport}
          onImported={openEditor}
          web={web}
        />
      )}
    </div>
  );
}
