import { PANEL_SPACE_TAB_HEIGHT } from '@/features/editor/core/editor-space/panelSpacePanes';
import { workSurfacePanes } from '@/features/editor/core/editor-space/workSurfacePanes';
import { WORK_SURFACE_PANE_INSET } from '@/shared/app-shell/metrics';
import { useCallback, type RefCallback } from 'react';
import type { MotionValue } from 'framer-motion';
import { useMountEffect } from '@repo/shared/react';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useCodeModeOwner } from '@/features/editor/core/code-mode/CodeModeContext';

const EMPTY_RECT = { x: 0, y: 0, width: 0, height: 0 };
/** Observe the entire work area; camera opening and reserved geometry use its shared partition. */
export function usePublishCanvasViewportRect(
  dockedLeadingInset: number | MotionValue<number>,
): RefCallback<HTMLDivElement> {
  const editor = useEditorSpace();
  const codeMode = useCodeModeOwner();
  const session = useOptionalCanvasSession();
  const split = editor?.sidePaneShown ?? false;
  const paneOwnsMain = editor?.borrowedMainId != null;
  const mainSide = editor?.mainSide ?? 'left';
  const publishWorkArea = editor?.publishWorkArea;
  const layoutOwner = editor?.layoutOwner;
  useMountEffect(() => () => {
    if (!session || session.binding.isCurrent())
      useCanvasViewportSizeStore.getState().setVisible(EMPTY_RECT, EMPTY_RECT);
  });
  // A callback ref reconnects only when shell inset/ownership changes. Divider
  // updates use the layout subscription, preserving the work area's observer.
  return useCallback(
    (surface) => {
      if (!surface) return;
      const publish = (): void => {
        if (session && !session.binding.isCurrent()) return;
        const { x, y, width, height } = surface.getBoundingClientRect();
        publishWorkArea?.({ x, y, width, height });
        const code = codeMode?.getMode() === 'code';
        const tabHeight = code && publishWorkArea ? PANEL_SPACE_TAB_HEIGHT : 0;
        codeMode?.setBounds({
          ...codeMode.getBounds(),
          preview: {
            x: x + WORK_SURFACE_PANE_INSET,
            y: y + WORK_SURFACE_PANE_INSET + tabHeight,
            width: Math.max(0, width - WORK_SURFACE_PANE_INSET * 2),
            height: Math.max(
              0,
              height - WORK_SURFACE_PANE_INSET * 2 - tabHeight,
            ),
          },
        });
        if (paneOwnsMain) return;
        if (code && codeMode) {
          const rect = codeMode.getCanvasViewportRect();
          const visible = {
            x: 0,
            y: 0,
            width: rect.width,
            height: rect.height,
          };
          useCanvasViewportSizeStore.getState().setVisible(visible, visible);
          return;
        }
        const layout = layoutOwner?.getSnapshot();
        const maximized = split && layout?.maximizedPaneId === 'side';
        // Main is always a pane NESTED in the work area, inset on every side;
        // the camera centres and fits in that pane, not in the whole area. A
        // side pane maximized over it leaves Main nothing visible.
        const panes = workSurfacePanes(
          width,
          height,
          layout,
          !split ? 'none' : maximized ? 'maximized' : 'split',
          WORK_SURFACE_PANE_INSET,
          mainSide,
        );
        const pane = panes.mainVisible
          ? panes.main
          : { left: 0, top: 0, width: 0, height };
        const mainX = x + pane.left;
        const mainY = y + pane.top;
        const leadingInset =
          typeof dockedLeadingInset === 'number'
            ? dockedLeadingInset
            : dockedLeadingInset.get();
        useCanvasViewportSizeStore.getState().setVisible(
          { x: mainX, y: mainY, width: pane.width, height: pane.height },
          {
            x: maximized ? x : mainX - leadingInset,
            y: mainY,
            width: maximized ? 0 : pane.width + leadingInset,
            height: pane.height,
          },
        );
      };
      const observer = new ResizeObserver(publish);
      observer.observe(surface);
      const unsubscribe = layoutOwner?.subscribe(publish);
      const stopCodeMode = codeMode?.subscribe(publish);
      window.addEventListener('resize', publish);
      publish();
      return () => {
        observer.disconnect();
        unsubscribe?.();
        stopCodeMode?.();
        window.removeEventListener('resize', publish);
      };
    },
    [
      dockedLeadingInset,
      split,
      paneOwnsMain,
      mainSide,
      publishWorkArea,
      session,
      layoutOwner,
      codeMode,
    ],
  );
}
