import { useWorkSurfaceLayout } from '@/features/editor/core/workspace/useWorkSurfacePanes';
import {
  WORK_SURFACE_PANE_INSET,
  WORK_SURFACE_TRAY_RADIUS,
} from '@/shared/app-shell/metrics';
import { useId, useState, type CSSProperties } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { cn } from '@repo/ui-kit/utils/cn';
import { ChevronLeft, Search } from '@repo/ui-kit/icons';
import { RequireWorkspaceCatalog } from '@/features/workspace-catalog';
import {
  useTabPalette,
  type TabPaletteMode,
} from '@/features/editor/core/hooks/useTabPalette';
import { useTabPaletteShortcut } from '@/features/editor/core/hooks/useTabPaletteShortcut';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceCanvasDocument } from '@/features/editor/core/workspace/WorkspaceCanvasDocument';
import {
  subscribeTabPalette,
  type TabPaletteTarget,
} from '@/features/editor/core/editor-tabs/tabPalette';
import { TabPaletteRow } from './TabPaletteRow';

/** The editor's floating surface — the toolbar's fill, shadow and the
 *  canvas container's radius — so the palette reads as part of the chrome. */
const TAB_PALETTE_SURFACE_STYLE: CSSProperties = {
  background: 'var(--floating-bg)',
  boxShadow: 'var(--floating-shadow)',
  borderRadius: WORK_SURFACE_TRAY_RADIUS,
};

export function TabPalette() {
  const [target, setTarget] = useState<TabPaletteTarget | null>(null);
  useTabPaletteShortcut();
  useMountEffect(() => subscribeTabPalette(setTarget));
  return target ? (
    <OpenTabPalette
      key={target}
      target={target}
      onClose={() => setTarget(null)}
    />
  ) : null;
}
function OpenTabPalette({
  target,
  onClose,
}: {
  target: TabPaletteTarget;
  onClose(): void;
}) {
  const [mode, setMode] = useState<TabPaletteMode>({ kind: 'start' });
  const actions = useEditorTabActions();
  const doc = useWorkspaceDoc();
  const layout = useWorkSurfaceLayout(WORK_SURFACE_PANE_INSET);
  // Centred on the whole content container — every canvas and browser pane,
  // split or not — never on the window, which the chat and tokens panels
  // beside it would skew.
  const bounds = layout
    ? {
        x: layout.workArea.x + WORK_SURFACE_PANE_INSET,
        y: layout.workArea.y + WORK_SURFACE_PANE_INSET,
        width: Math.max(0, layout.workArea.width - 2 * WORK_SURFACE_PANE_INSET),
        height: Math.max(
          0,
          layout.workArea.height - 2 * WORK_SURFACE_PANE_INSET,
        ),
      }
    : null;
  const backdropStyle:
    | (CSSProperties & Record<`--tab-palette-${string}`, string>)
    | undefined = bounds
    ? {
        '--tab-palette-pane-left': `${bounds.x}px`,
        '--tab-palette-pane-top': `${bounds.y}px`,
        '--tab-palette-pane-width': `${bounds.width}px`,
        '--tab-palette-pane-height': `${bounds.height}px`,
      }
    : undefined;
  const props = {
    target,
    mode,
    onMode: setMode,
    onClose,
    actions,
    currentWorkspaceId: doc.id,
  };
  const workspaceId = mode.kind === 'pages' ? mode.workspace?.id : undefined;
  const body = (
    <RequireWorkspaceCatalog
      pending={
        <p className='p-4 text-label text-app-label-faint' role='status'>
          Loading workspaces…
        </p>
      }
      failed={() => (
        <p className='p-4 text-label text-app-label-faint' role='alert'>
          Workspaces are unavailable. Try opening the palette again.
        </p>
      )}
    >
      <PaletteBody key={workspaceId ?? mode.kind} {...props} />
    </RequireWorkspaceCatalog>
  );
  const content =
    workspaceId && workspaceId !== doc.id ? (
      <WorkspaceCanvasDocument key={workspaceId} workspaceId={workspaceId}>
        {body}
      </WorkspaceCanvasDocument>
    ) : (
      body
    );
  return (
    <Dialog
      open
      onClose={onClose}
      closeOnOutsideClick
      ariaLabel={target === 'main' ? 'Open a tab' : 'Open a side view'}
      className='w-[min(520px,var(--tab-palette-available-width,calc(100vw-32px)))] overflow-hidden'
      surface='bare'
      style={TAB_PALETTE_SURFACE_STYLE}
      backdropClassName={cn(
        'bg-transparent',
        bounds && [
          'pl-[calc(var(--tab-palette-pane-left)+12px)] pr-[max(12px,calc(100vw-var(--tab-palette-pane-left)-var(--tab-palette-pane-width)+12px))]',
          'pt-[calc(var(--tab-palette-pane-top)+12px)] pb-[max(12px,calc(100dvh-var(--tab-palette-pane-top)-var(--tab-palette-pane-height)+12px))]',
          '[--tab-palette-available-width:max(0px,calc(var(--tab-palette-pane-width)-24px))]',
        ],
      )}
      backdropStyle={backdropStyle}
    >
      {content}
    </Dialog>
  );
}
function PaletteBody(props: Parameters<typeof useTabPalette>[0]) {
  const palette = useTabPalette(props);
  const id = useId();
  const input = (
    <input
      autoFocus
      type='text'
      role='combobox'
      aria-label='Search projects, pages, workspaces or actions'
      aria-expanded={true}
      aria-autocomplete='list'
      aria-controls={id}
      aria-activedescendant={
        palette.active
          ? `${id}-${encodeURIComponent(palette.active.id)}`
          : undefined
      }
      autoComplete='off'
      spellCheck={false}
      placeholder={
        props.mode.kind === 'pages'
          ? 'Search pages…'
          : 'Search projects, pages, workspaces or actions…'
      }
      value={palette.query}
      onChange={(event) => palette.changeQuery(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          palette.move(event.key === 'ArrowDown' ? 1 : -1);
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          if (palette.active) palette.select(palette.active);
        }
      }}
      className='h-full min-w-0 flex-1 border-0 bg-transparent text-title text-foreground outline-none placeholder:text-app-label-faint'
    />
  );
  return (
    <div className='flex max-h-[min(440px,70dvh)] flex-col'>
      <div className='flex h-12 shrink-0 items-center gap-3 px-4'>
        {props.mode.kind === 'start' ? (
          <Search
            size={15}
            strokeWidth={1.6}
            aria-hidden='true'
            className='shrink-0 text-app-label-faint'
          />
        ) : (
          <button
            type='button'
            aria-label='Back to tab menu'
            onClick={() => props.onMode({ kind: 'start' })}
            className='flex size-5 shrink-0 items-center justify-center rounded text-app-label-muted hover:bg-app-control-hover hover:text-foreground'
          >
            <ChevronLeft size={14} aria-hidden='true' />
          </button>
        )}
        {input}
        <kbd className='shrink-0 font-sans text-caption text-app-label-faint'>
          esc
        </kbd>
      </div>
      <div
        aria-hidden='true'
        className='mx-4 h-px shrink-0 bg-[var(--panel-separator)]'
      />
      {props.mode.kind === 'pages' && props.mode.workspace ? (
        <div className='px-4 pt-3 text-label text-app-label-muted'>
          {props.mode.workspace.name}
        </div>
      ) : null}
      <div
        role='listbox'
        id={id}
        aria-label='Projects, pages, workspaces and actions'
        className='min-h-0 overflow-y-auto px-2 pb-2'
      >
        {palette.items.map((item, index) => {
          const startsSection =
            index === 0 || palette.items[index - 1]?.section !== item.section;
          return (
            // 6px between the rows of a section, so a hovered and a selected row
            // never touch.
            <div key={item.id} className={startsSection ? undefined : 'pt-1.5'}>
              {startsSection ? (
                // Headed like the editor's own modules (Tasks, Layers).
                <div className='px-2.5 pt-3.5 pb-1.5 text-label font-normal text-app-label-faint'>
                  {item.section}
                </div>
              ) : null}
              <TabPaletteRow
                id={`${id}-${encodeURIComponent(item.id)}`}
                item={item}
                active={palette.active?.id === item.id}
                onSelect={() => palette.select(item)}
              />
            </div>
          );
        })}
        {palette.projectsFailed ? (
          <p
            role='status'
            className='px-2.5 py-2 text-label text-app-label-faint'
          >
            Local projects could not load. Reopen this menu to try again.
          </p>
        ) : palette.projectsLoading ? (
          <p
            role='status'
            className='px-2.5 py-2 text-label text-app-label-faint'
          >
            Loading projects…
          </p>
        ) : null}
        {palette.loading ? (
          <p
            role='status'
            className='px-2.5 py-2 text-label text-app-label-faint'
          >
            Loading workspaces…
          </p>
        ) : null}
        {palette.failed ? (
          <p
            role='status'
            className='px-2.5 py-2 text-label text-app-label-faint'
          >
            Some workspaces could not load.
          </p>
        ) : null}
        {!palette.items.length && !palette.loading ? (
          <p className='px-2.5 py-6 text-center text-label text-app-label-faint'>
            No matches.
          </p>
        ) : null}
      </div>
    </div>
  );
}
