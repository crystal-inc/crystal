import { useRef, useState } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import type { DragStartEvent, DragEndEvent } from '@repo/ui-kit/list/drag';
import { useEditorTabsOwner } from './useEditorTabs';
import { useEditorTabActions } from './useEditorTabActions';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import {
  resolveSplitDropZone,
  type SplitDropZone,
} from '../editor-space/splitDropZone';
import { WORK_SURFACE_PANE_INSET } from '@/shared/app-shell/metrics';

export function useEditorTabDrag() {
  const { controller } = useEditorTabsOwner();
  const actions = useEditorTabActions();
  const editor = useEditorSpace();
  const stripRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; x: number; y: number } | null>(null);
  const consumed = useRef(false);
  const [zone, setZone] = useState<SplitDropZone | null>(null);
  useWindowEvent('pointermove', (event: PointerEvent) => {
    if (!drag.current) return;
    drag.current = { ...drag.current, x: event.clientX, y: event.clientY };
    setZone(
      editor
        ? resolveSplitDropZone(
            { x: event.clientX, y: event.clientY },
            editor.workArea,
            editor.layout,
            WORK_SURFACE_PANE_INSET,
          )
        : null,
    );
  });
  return {
    stripRef,
    zone,
    consumedByDrag: () => {
      if (!consumed.current) return false;
      consumed.current = false;
      return true;
    },
    onDragStart: (event: DragStartEvent) => {
      consumed.current = true;
      drag.current = {
        id: event.sourceId,
        x: event.initialX,
        y: event.initialY,
      };
    },
    onDragEnd: (event: DragEndEvent) => {
      const point = drag.current;
      drag.current = null;
      setZone(null);
      // The browser dispatches a click immediately after pointerup. Only consume
      // that click; a cancelled drag must not swallow a later selection.
      window.setTimeout(() => {
        consumed.current = false;
      }, 0);
      if (!point || event.canceled) return;
      const tab = controller
        .getSnapshot()
        .tabs.find((tab) => tab.id === point.id);
      if (!tab) return;
      const drop = editor
        ? resolveSplitDropZone(
            point,
            editor.workArea,
            editor.layout,
            WORK_SURFACE_PANE_INSET,
          )
        : null;
      if (drop) {
        if (drop.pane === 'main') actions.activate(tab);
        else if (tab.resource.kind === 'canvas')
          actions.openPage(
            tab.resource.workspaceId,
            tab.resource.pageId,
            tab.title,
            tab.workspaceName,
            'side',
          );
        else {
          const contentId = tab.resource.contentViewId;
          const saved = editor?.panes
            .flatMap((pane) => pane.tabs)
            .find((content) => content.adapter.descriptor.viewId === contentId)
            ?.adapter.captureViewState?.();
          const url =
            saved &&
            typeof saved === 'object' &&
            'url' in saved &&
            typeof saved.url === 'string'
              ? saved.url
              : null;
          actions.openBrowser('side', url);
        }
        return;
      }
      const rows = Array.from(
        stripRef.current?.querySelectorAll<HTMLElement>('[data-page-tab-id]') ??
          [],
      );
      const target = rows.find((row) => {
        const rect = row.getBoundingClientRect();
        return (
          point.x >= rect.left &&
          point.x <= rect.right &&
          point.y >= rect.top &&
          point.y <= rect.bottom
        );
      });
      const targetId = target?.dataset.pageTabId;
      if (targetId) controller.move(tab.id, targetId);
    },
  };
}
