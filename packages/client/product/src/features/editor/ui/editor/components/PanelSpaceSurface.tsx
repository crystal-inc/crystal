import {
  useCallback,
  useId,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import { getClientHost } from '@/platform';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { useMountEffect } from '@repo/shared/react';
import { Plus, X } from '@repo/ui-kit/icons';
import { DragProvider, useDraggable } from '@repo/ui-kit/list/drag';
import {
  isPanelSpacePane,
  nextPanelSpacePane,
  PANEL_SPACE_TAB_HEIGHT,
  panelSpaceContentRect,
  panelSpaceRects,
  panelSpaceResizeRange,
  type PanelSpacePaneId,
  type PanelSpaceSplitSide,
} from '@/features/editor/core/editor-space/panelSpacePanes';
import type { PaneRect } from '@/features/editor/core/editor-space/workSurfacePanes';
import type {
  EditorPane,
  EditorPaneContent,
  useEditorSpace,
  WorkArea,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_PANE_INSET,
} from '@/shared/app-shell/metrics';
import { paneTraySurfaceLayers } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';
import { clampPanelSize, Panel } from '@/shared/panel';
import { PanelSpaceTools } from './PanelSpaceTools';
import { usePanelSpaceTabDrag } from '@/features/editor/core/hooks/usePanelSpaceTabDrag';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { SpaceDockPreview } from './SpaceDockPreview';
import {
  SpaceTabLabel,
  spaceTabCloseClassName,
  spaceTabLabelClassName,
  spaceTabShellClassName,
} from './spaceTabStyles';

type Editor = NonNullable<ReturnType<typeof useEditorSpace>>;
const inset = WORK_SURFACE_PANE_INSET;
const noMetadata = () => () => {};
const buttonClass =
  'flex h-[22px] shrink-0 items-center justify-center gap-1.5 rounded-[7px] px-1.5 text-app-label-muted hover:bg-app-control-hover hover:text-foreground';
const TAB_STRIP_FADE_RIGHT = '--tab-strip-fade-right';
const TAB_STRIP_MASK = edgeFadeMask(
  'to right',
  '0px',
  `var(${TAB_STRIP_FADE_RIGHT}, 0px)`,
);

function updateTabStripFade(strip: HTMLDivElement) {
  const clipped = strip.scrollWidth - strip.clientWidth - strip.scrollLeft;
  const fade = Math.min(16, strip.clientWidth / 2, Math.max(0, clipped));
  strip.style.setProperty(TAB_STRIP_FADE_RIGHT, `${fade}px`);
}

function observeTabStrip(strip: HTMLDivElement | null) {
  const row = strip?.firstElementChild;
  if (!strip || !row) return;
  const observer = new ResizeObserver(() => updateTabStripFade(strip));
  observer.observe(strip);
  observer.observe(row);
  return () => observer.disconnect();
}

export function PanelSpaceSurface({
  editor,
  area,
}: {
  editor: Editor;
  area: WorkArea;
}) {
  useMountEffect(editor.initializeSpace);
  const { closeSpaceTab } = useEditorTabActions();
  const panes = editor.panelSpace ?? [];
  const rects = panelSpaceRects(
    Math.max(0, area.width - inset * 2),
    Math.max(0, area.height - inset * 2),
    panes.length,
    inset,
    editor.panelSpaceSplit,
  );
  const holes = panes.map((_, index) =>
    panelSpaceContentRect(rects[index]!, inset),
  );
  const canSplit = !!nextPanelSpacePane(panes);
  const [left, right, bottom] = rects;
  const resize = (side: PanelSpaceSplitSide, share: number) => {
    if (editor.anchor !== null)
      editor.layoutOwner.resizePanelSpace(editor.anchor, side, share);
  };
  const { preview, tabRef, selectTab, onDragStart, onDragEnd } =
    usePanelSpaceTabDrag(editor, area);

  return (
    <DragProvider onDragStart={onDragStart} onDragEnd={onDragEnd}>
      {preview ? (
        <SpaceDockPreview
          cards={preview.cards}
          tab={preview.tab}
          scale={preview.scale}
          tabRef={tabRef}
        />
      ) : null}
      <div
        className='pointer-events-none absolute z-0'
        style={{
          left: area.x,
          top: area.y,
          width: area.width,
          height: area.height,
        }}
      >
        <div
          aria-hidden='true'
          className='absolute inset-0'
          style={paneTraySurfaceLayers({
            width: area.width,
            height: area.height,
            holes,
            radius: WORK_SURFACE_CORNER_RADIUS,
          })}
        />
        {panes.map((pane, index) =>
          isPanelSpacePane(pane.id) ? (
            <SpacePane
              key={pane.id}
              editor={editor}
              pane={pane}
              paneId={pane.id}
              index={index}
              rect={rects[index]!}
              single={panes.length === 1}
              canSplit={canSplit && index === panes.length - 1}
              select={selectTab}
              close={closeSpaceTab}
            />
          ) : null,
        )}
        {left && right ? (
          <SpaceDivider
            side='left'
            leading={left}
            trailing={right}
            resize={resize}
          />
        ) : null}
        {right && bottom ? (
          <SpaceDivider
            side='top'
            leading={right}
            trailing={bottom}
            resize={resize}
          />
        ) : null}
      </div>
    </DragProvider>
  );
}

function SpaceDivider({
  side,
  leading,
  trailing,
  resize,
}: {
  side: PanelSpaceSplitSide;
  leading: PaneRect;
  trailing: PaneRect;
  resize(side: PanelSpaceSplitSide, share: number): void;
}) {
  const columns = side === 'left';
  const size = columns ? leading.width : leading.height;
  const extent = size + (columns ? trailing.width : trailing.height);
  const dragExtent = useRef<number | null>(null);
  const range = panelSpaceResizeRange(extent, side);
  if (range.minSize === range.maxSize) return null;

  return (
    <div
      className='absolute z-10'
      style={{
        left:
          inset +
          (columns ? (leading.left + size + trailing.left) / 2 : leading.left),
        top:
          inset +
          (columns ? leading.top : (leading.top + size + trailing.top) / 2),
        width: columns ? 0 : leading.width,
        height: columns ? leading.height : 0,
      }}
    >
      <Panel.Provider
        state={{ collapsed: false, side, size, offset: 0, topOffset: 0 }}
        meta={range}
        actions={{
          toggle() {},
          beginResize: () => {
            dragExtent.current = extent;
          },
          endResize: () => {
            dragExtent.current = null;
          },
          resize: (nextSize) => {
            const available = dragExtent.current ?? extent;
            const { minSize, maxSize } = panelSpaceResizeRange(available, side);
            resize(
              side,
              clampPanelSize(nextSize, minSize, maxSize) / available,
            );
          },
        }}
      >
        <Panel.ResizeHandle
          label={columns ? 'Resize Space columns' : 'Resize right panels'}
        />
      </Panel.Provider>
    </div>
  );
}

function SpacePane({
  editor,
  pane,
  paneId,
  index,
  rect,
  single,
  canSplit,
  select,
  close,
}: {
  editor: Editor;
  pane: EditorPane;
  paneId: PanelSpacePaneId;
  index: number;
  rect: PaneRect;
  single: boolean;
  canSplit: boolean;
  select(id: string): void;
  close(id: string): void;
}) {
  const publish = editor.publishOutlet;
  const outlet = useCallback(
    (el: HTMLDivElement | null) => publish(paneId, el),
    [publish, paneId],
  );
  const active = pane.tabs.find(
    (tab) => tab.adapter.descriptor.viewId === pane.activeViewId,
  );
  const { theme } = useTheme();
  const paneBackground = resolveWorkSurfaceColor(
    DEFAULT_WORK_SURFACE_COLOR,
    theme,
  );
  const nativeCanvas =
    active?.adapter.descriptor.resource.kind === 'canvas' &&
    getClientHost().renderer.kind === 'native';
  const picker =
    active?.adapter.descriptor.resource.kind === 'tools' ? active : null;
  const panelId = useId();
  return (
    <section
      aria-label={`Pane ${index + 1}`}
      data-panel-space-pane={paneId}
      className='pointer-events-auto absolute flex min-w-0 flex-col'
      style={{
        left: rect.left + inset,
        top: rect.top + inset,
        width: rect.width,
        height: rect.height,
      }}
    >
      <div
        data-panel-space-tab-strip
        className='flex shrink-0 items-start gap-1 px-0.5'
        style={{ height: PANEL_SPACE_TAB_HEIGHT }}
      >
        <div
          ref={observeTabStrip}
          role='tablist'
          aria-label={`Pane ${index + 1} tabs`}
          className='-mx-1 -my-1 min-w-0 overflow-x-auto px-1 py-1 [scrollbar-width:none]'
          style={{ maskImage: TAB_STRIP_MASK, WebkitMaskImage: TAB_STRIP_MASK }}
          onScroll={(event) => updateTabStripFade(event.currentTarget)}
        >
          <div className='flex w-max items-center gap-0.5'>
            {pane.tabs.map((tab) => {
              const id = tab.adapter.descriptor.viewId;
              return (
                <SpaceTab
                  key={id}
                  tab={tab}
                  panelId={panelId}
                  active={id === pane.activeViewId}
                  onSelect={() => select(id)}
                  onClose={() => close(id)}
                />
              );
            })}
            <span
              data-panel-space-tab-slot
              aria-hidden='true'
              hidden
              className='invisible h-[22px] max-w-44 shrink-0 truncate px-[26px] text-label font-[420]'
            />
          </div>
        </div>
        <button
          type='button'
          aria-label='Add tab'
          title='Add tab'
          className={buttonClass}
          onClick={() => editor.addSpaceTab(paneId)}
        >
          <Plus size={13} aria-hidden='true' />
        </button>
        {canSplit ? (
          <button
            type='button'
            aria-label='Split'
            title={single ? 'Add panel on the right' : 'Add panel below right'}
            className={`ml-auto ${buttonClass} pr-2 text-label font-[420]`}
            onClick={editor.addSpacePane}
          >
            <span
              aria-hidden='true'
              className='grid h-3 w-4 grid-cols-2 grid-rows-2 gap-0.5'
            >
              <span className='row-span-2 rounded-[2px] border border-current' />
              <span
                className={`rounded-[2px] border border-current ${single ? 'row-span-2' : ''}`}
              />
              {single ? null : (
                <span className='rounded-[2px] border border-current' />
              )}
            </span>
            Split
          </button>
        ) : null}
      </div>
      <div
        id={panelId}
        role='tabpanel'
        aria-labelledby={pane.activeViewId ?? undefined}
        data-canvas-opening
        className='relative min-h-0 flex-1 overflow-hidden'
        style={
          {
            borderRadius: WORK_SURFACE_CORNER_RADIUS,
            boxShadow: 'var(--app-split-pane-shadow)',
            '--space-pane-background': paneBackground,
          } as CSSProperties
        }
        onPointerDown={
          picker
            ? () =>
                editor.focus(picker.adapter.descriptor.viewId, {
                  awaitRegistration: true,
                })
            : undefined
        }
      >
        <div
          ref={outlet}
          className='absolute inset-0 overflow-hidden empty:bg-[var(--space-pane-background)]'
          style={{
            // A mounted native canvas carries its own cover between panes.
            backgroundColor: nativeCanvas ? undefined : paneBackground,
          }}
        />
        {picker ? (
          <PanelSpaceTools
            key={picker.adapter.descriptor.viewId}
            paneId={paneId}
            anchor={pane.anchor}
            viewId={picker.adapter.descriptor.viewId}
            single={single}
          />
        ) : null}
      </div>
    </section>
  );
}

function SpaceTab({
  tab,
  panelId,
  active,
  onSelect,
  onClose,
}: {
  tab: EditorPaneContent;
  panelId: string;
  active: boolean;
  onSelect(): void;
  onClose(): void;
}) {
  const { viewId, resource } = tab.adapter.descriptor;
  const { ref } = useDraggable(viewId);
  const title = useSyncExternalStore(
    tab.adapter.subscribeMetadata ?? noMetadata,
    () => tab.adapter.getMetadata?.().title || tab.title || 'View',
  );
  return (
    <div
      data-panel-space-tab={viewId}
      className={`${spaceTabShellClassName(active)}
      data-[panel-space-tab-parked]:invisible data-[space-tab-aloft]:opacity-0`}
    >
      <button
        id={viewId}
        type='button'
        role='tab'
        aria-controls={panelId}
        aria-selected={active}
        ref={ref}
        onPointerDown={(event) => {
          if (event.button === 0)
            event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        title={title}
        onClick={onSelect}
        className={`${spaceTabLabelClassName} cursor-grab touch-none select-none`}
      >
        <SpaceTabLabel browser={resource.kind === 'browser'} title={title} />
      </button>
      <button
        type='button'
        aria-label={`Close ${title}`}
        title={`Close ${title}`}
        className={`${spaceTabCloseClassName} hover:bg-app-control-hover hover:text-foreground`}
        onClick={onClose}
      >
        <X aria-hidden='true' size={8} viewBox='6 6 12 12' strokeWidth={1.5} />
      </button>
    </div>
  );
}
