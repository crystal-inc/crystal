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
import { sameStripList } from '../editor-tabs/tabStripProjection';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useWorkspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import { editorTabWorkspaceKey } from '../editor-tabs/editorTabs';
import { usePageActions } from './usePage';

export function useEditorTabDrag() {
  const { controller } = useEditorTabsOwner();
  const actions = useEditorTabActions();
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const identity = useWorkspaceViewIdentity();
  const pageActions = usePageActions();
  const stripRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; x: number; y: number } | null>(null);
  const consumed = useRef(false);
  const [zone, setZone] = useState<SplitDropZone | null>(null);
  useWindowEvent('pointermove', (event: PointerEvent) => {
    if (!drag.current) return;
    drag.current = { ...drag.current, x: event.clientX, y: event.clientY };
    const dragged = drag.current.id;
    const splitting =
      controller.getSnapshot().tabs.find((tab) => tab.id === dragged)?.resource
        .kind !== 'split';
    setZone(
      splitting && editor
        ? resolveSplitDropZone(
            { x: event.clientX, y: event.clientY },
            editor.workArea,
            editor.layout,
            WORK_SURFACE_PANE_INSET,
            editor.mainSide,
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
            editor.mainSide,
          )
        : null;
      if (drop && tab.resource.kind !== 'split') {
        actions.dropOnSide(tab, drop.side);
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
      const targetTab = controller
        .getSnapshot()
        .tabs.find((value) => value.id === target?.dataset.pageTabId);
      // Pages reorder among pages, spaces among spaces.
      if (!targetTab || !sameStripList(tab, targetTab, identity.key)) return;
      // The open document's pages follow its own order: moving one reorders
      // the document's pages.
      if (
        tab.resource.kind === 'canvas' &&
        targetTab.resource.kind === 'canvas' &&
        editorTabWorkspaceKey(tab.resource) === identity.key
      ) {
        const ids = doc
          .getPages()
          .map((page) => page.id)
          .filter((id) => id !== (tab.resource as { pageId: string }).pageId);
        ids.splice(
          ids.indexOf(targetTab.resource.pageId),
          0,
          tab.resource.pageId,
        );
        pageActions.reorderPages(ids);
        return;
      }
      controller.move(tab.id, targetTab.id);
    },
  };
}
