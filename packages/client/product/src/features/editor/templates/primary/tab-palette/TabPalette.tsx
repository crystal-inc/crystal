import { useWorkSurfaceLayout } from '@/features/editor/core/workspace/useWorkSurfacePanes';
import { WORK_SURFACE_PANE_INSET } from '@/shared/app-shell/metrics';
import { useId, useState, type CSSProperties } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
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
  const side = target === 'side' ? layout?.panes.side : null;
  const bounds =
    side && layout
      ? {
          x: layout.workArea.x + side.left,
          y: layout.workArea.y + side.top,
          width: side.width,
          height: side.height,
        }
      : null;
  const backdropStyle: CSSProperties | undefined = bounds
    ? {
        paddingLeft: bounds.x + 12,
        paddingRight: `max(12px, calc(100vw - ${bounds.x + bounds.width - 12}px))`,
        paddingTop: bounds.y + 12,
        paddingBottom: `max(12px, calc(100dvh - ${bounds.y + bounds.height - 12}px))`,
      }
    : undefined;
  const maxHeight = bounds
    ? Math.min(600, Math.max(0, bounds.height - 24))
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
        <p className='p-5 text-label text-foreground-secondary' role='status'>
          Loading workspaces…
        </p>
      }
      failed={() => (
        <p className='p-5 text-label text-foreground-secondary' role='alert'>
          Workspaces are unavailable. Try opening the palette again.
        </p>
      )}
    >
      <PaletteBody
        key={workspaceId ?? mode.kind}
        {...props}
        maxHeight={maxHeight}
      />
    </RequireWorkspaceCatalog>
  );
  return (
    <Dialog
      open
      onClose={onClose}
      closeOnOutsideClick
      ariaLabel={target === 'main' ? 'Open a tab' : 'Open a side view'}
      className='w-[min(560px,calc(100vw-32px))] overflow-hidden rounded-2xl'
      backdropClassName='bg-background/25'
      backdropStyle={backdropStyle}
      style={
        bounds
          ? { width: Math.max(0, Math.min(560, bounds.width - 24)) }
          : undefined
      }
    >
      {workspaceId && workspaceId !== doc.id ? (
        <WorkspaceCanvasDocument key={workspaceId} workspaceId={workspaceId}>
          {body}
        </WorkspaceCanvasDocument>
      ) : (
        body
      )}
    </Dialog>
  );
}
function PaletteBody({
  maxHeight,
  ...props
}: Parameters<typeof useTabPalette>[0] & { maxHeight?: number }) {
  const palette = useTabPalette(props);
  const id = useId();
  const input = (
    <input
      autoFocus
      type='text'
      role='combobox'
      aria-label='Search pages, workspaces or actions'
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
          : 'Search pages, workspaces or actions…'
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
      className='h-full min-w-0 flex-1 border-0 bg-transparent text-[15px] text-foreground outline-none placeholder:text-foreground-secondary'
    />
  );
  return (
    <div
      className='flex max-h-[min(600px,calc(100dvh-48px))] flex-col'
      style={{ maxHeight }}
    >
      <div className='flex h-14 shrink-0 items-center gap-3 border-b border-[var(--panel-separator)] px-5'>
        {props.mode.kind === 'start' ? (
          <Search
            size={16}
            aria-hidden='true'
            className='shrink-0 text-foreground-secondary'
          />
        ) : (
          <button
            type='button'
            aria-label='Back to tab menu'
            onClick={() => props.onMode({ kind: 'start' })}
            className='flex size-5 shrink-0 items-center justify-center rounded text-foreground-secondary hover:bg-app-control-hover'
          >
            <ChevronLeft size={16} aria-hidden='true' />
          </button>
        )}
        {input}
        <kbd className='rounded-[5px] border border-[var(--panel-border)] px-1.5 py-0.5 text-[10px] text-foreground-secondary'>
          esc
        </kbd>
      </div>
      {props.mode.kind === 'pages' && props.mode.workspace ? (
        <div className='px-5 pt-3 text-[11px] text-foreground-secondary'>
          {props.mode.workspace.name}
        </div>
      ) : null}
      <div
        role='listbox'
        id={id}
        aria-label='Pages, workspaces and actions'
        className='min-h-0 overflow-y-auto p-2 pt-0'
      >
        {palette.items.map((item, index) => (
          <div key={item.id}>
            {index === 0 ||
            palette.items[index - 1]?.section !== item.section ? (
              <div className='flex h-7 items-center px-3 text-[10px] text-foreground-secondary'>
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
        ))}
        {palette.loading ? (
          <p
            role='status'
            className='px-3 py-2 text-label text-foreground-secondary'
          >
            Loading workspaces…
          </p>
        ) : null}
        {palette.failed ? (
          <p
            role='status'
            className='px-3 py-2 text-label text-foreground-secondary'
          >
            Some workspaces could not load.
          </p>
        ) : null}
        {!palette.items.length && !palette.loading ? (
          <p className='px-3 py-4 text-label text-foreground-secondary'>
            No matches.
          </p>
        ) : null}
      </div>
    </div>
  );
}
