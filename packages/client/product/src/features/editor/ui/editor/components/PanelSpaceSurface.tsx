import { Tooltip } from '@repo/ui-kit/overlays';
import { useCallback, useId, useRef, type CSSProperties } from 'react';
import { getClientHost } from '@/platform';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { useMountEffect } from '@repo/shared/react';
import { DragProvider } from '@repo/ui-kit/list/drag';
import {
  isPanelSpacePane,
  nextPanelSpacePane,
  panelSpaceContentRect,
  panelSpaceRects,
  panelSpaceResizeRange,
  type PanelSpacePaneId,
  type PanelSpaceSplitSide,
} from '@/features/editor/core/editor-space/panelSpacePanes';
import type { SplitSide } from '@/features/editor/core/editor-tabs/editorTabs';
import type { PaneRect } from '@/features/editor/core/editor-space/workSurfacePanes';
import type {
  EditorPane,
  useEditorSpace,
  WorkArea,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_PANE_INSET,
} from '@/shared/app-shell/metrics';
import { paneTraySurfaceLayers } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { clampPanelSize, Panel } from '@/shared/panel';
import { PanelSpaceTools } from './PanelSpaceTools';
import { usePanelSpaceTabDrag } from '@/features/editor/core/hooks/usePanelSpaceTabDrag';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { SpaceDockPreview } from './SpaceDockPreview';
import { PaneTabs, paneTabActionClassName } from './PaneTabs';

type Editor = NonNullable<ReturnType<typeof useEditorSpace>>;
const inset = WORK_SURFACE_PANE_INSET;

export function PanelSpaceSurface({
  editor,
  area,
  embedded = false,
}: {
  editor: Editor;
  area: WorkArea;
  embedded?: boolean;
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
  const dockTabOnSide = (id: string, side: SplitSide) => {
    const target = panes[side === 'left' ? 0 : 1];
    if (panes.length === 1) {
      editor.dockSpaceTab(id, { kind: 'split', placement: side });
    } else if (target && isPanelSpacePane(target.id)) {
      editor.dockSpaceTab(id, { kind: 'pane', paneId: target.id }, true);
    }
  };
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
          left: embedded ? 0 : area.x,
          top: embedded ? 0 : area.y,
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
              splitTab={dockTabOnSide}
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
  splitTab,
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
  splitTab(id: string, side: SplitSide): void;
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
      <PaneTabs
        space
        label={`Pane ${index + 1} tabs`}
        tabs={pane.tabs.map((tab) => {
          const id = tab.adapter.descriptor.viewId;
          return {
            id,
            tab,
            panelId,
            active: id === pane.activeViewId,
            menu: {
              split: {
                left:
                  single || index !== 0
                    ? () => splitTab(id, 'left')
                    : undefined,
                right: index !== 1 ? () => splitTab(id, 'right') : undefined,
              },
            },
            onSelect: () => select(id),
            onClose: () => close(id),
          };
        })}
        add={{ label: 'Add tab', onClick: () => editor.addSpaceTab(paneId) }}
        actions={
          canSplit ? (
            <Tooltip
              description={
                single ? 'Add panel on the right' : 'Add panel below right'
              }
            >
              <button
                type='button'
                aria-label='Split'
                className={`ml-auto ${paneTabActionClassName} pr-2 text-label`}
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
            </Tooltip>
          ) : null
        }
      />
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
