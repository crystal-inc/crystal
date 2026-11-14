import { useCallback } from 'react';
import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';
import {
  isWorkspacePage,
  mainViewResource,
  sameViewResource,
  type EditorTab,
  type EditorViewResource,
} from '../editor-tabs/editorTabs';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useWorkspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import { useCodeModeOwner } from './CodeModeContext';
import {
  CODE_CANVAS_TAB,
  codeModeTabs,
  type CodeModeTab,
} from './codeModePresentation';

type CanvasTab = EditorTab & {
  resource: Extract<EditorViewResource, { kind: 'canvas' }>;
};

export function isCodeDesignTab(tab: EditorTab | undefined): tab is CanvasTab {
  return tab?.resource.kind === 'canvas';
}

export function resolveCodeCanvasTab(
  tabs: readonly EditorTab[],
  activeTabId: string | null,
  sourceId: string | null,
) {
  const source = tabs.find((tab) => tab.id === sourceId);
  if (isCodeDesignTab(source)) return source;
  const active = tabs.find((tab) => tab.id === activeTabId);
  if (!active || isCodeDesignTab(active)) return active;
  const main = mainViewResource(active);
  if (main.kind === 'canvas')
    return tabs.find(
      (tab) => isCodeDesignTab(tab) && sameViewResource(tab.resource, main),
    );
}

export function useNavigateCodePage() {
  const owner = useCodeModeOwner();
  const tabs = useOptionalEditorTabsOwner()?.controller;
  const { key } = useWorkspaceViewIdentity();
  return useCallback(
    (pageId: string) => {
      if (owner?.getMode() !== 'code' || !tabs) return false;
      const snapshot = tabs.getSnapshot();
      const tab = snapshot.tabs.find(
        (tab) =>
          isCodeDesignTab(tab) &&
          isWorkspacePage(tab, key) &&
          tab.resource.pageId === pageId,
      );
      if (!tab) return false;
      // A click on the current Page still supersedes deferred navigation.
      tabs.captureIntent();
      if (!owner.getDockLayout().canvasSourceId)
        owner.setCanvasSource(
          resolveCodeCanvasTab(snapshot.tabs, snapshot.activeTabId, null)?.id ??
            tab.id,
        );
      owner.openCanvasTab(tab.id);
      return true;
    },
    [owner, tabs, key],
  );
}

export function useCodeModeDockActions() {
  const owner = useCodeModeOwner();
  const editor = useEditorSpace();
  const tabs = useOptionalEditorTabsOwner()?.controller;

  const designTab = (id: string | null) => {
    const snapshot = tabs?.getSnapshot();
    if (!snapshot) return;
    if (id === null)
      return resolveCodeCanvasTab(
        snapshot.tabs,
        snapshot.activeTabId,
        owner?.getDockLayout().canvasSourceId ?? null,
      );
    const tab = snapshot.tabs.find((item) => item.id === id);
    if (isCodeDesignTab(tab)) return tab;
  };

  const candidates = () =>
    owner && editor
      ? codeModeTabs(
          owner.getDockLayout(),
          editor.getCodeBrowserIds(),
          new Set(
            tabs
              ?.getSnapshot()
              .tabs.filter(isCodeDesignTab)
              .map(({ id }) => id),
          ),
        )
      : [];

  const placeInPip = (view: CodeModeTab, keepTab: boolean) => {
    if (!owner || !editor || owner.getMode() !== 'code') return;
    if (
      view.kind === 'browser' &&
      view.id === null &&
      !editor.presentation?.content
    )
      return;
    const base = designTab(null);
    const target = view.kind === 'design' ? designTab(view.id) : undefined;
    if (view.kind === 'design' && !target) return;
    const normalized =
      target && target.id === base?.id ? CODE_CANVAS_TAB : view;
    if (base && !owner.getDockLayout().canvasSourceId)
      owner.setCanvasSource(base.id);
    owner.placeViewInPip(normalized, keepTab, candidates());
  };

  return {
    showCurrentCanvas() {
      if (!owner) return;
      const floating = owner.getPipView();
      const selected = tabs?.getSnapshot().activeTabId;
      const available = candidates();
      const current = available.find(
        (tab) =>
          tab.kind === 'design' &&
          (tab.id ?? owner.getDockLayout().canvasSourceId) === selected,
      );
      owner.selectView(
        floating?.kind === 'design' ? floating : (current ?? CODE_CANVAS_TAB),
      );
    },
    closePip() {
      owner?.closePip();
    },
    closeCanvasTab(view: CodeModeTab) {
      owner?.closeCanvasTab(view, candidates());
    },
    select(view: CodeModeTab) {
      if (!owner || !editor) return;
      if (view.kind === 'design') {
        if (designTab(view.id)) owner.selectView(view);
        return;
      }
      if (!editor.selectCodeBrowser(view.id)) return;
      const id =
        view.id ?? editor.presentation?.content?.adapter.descriptor.viewId;
      if (id) editor.focus(id, { awaitRegistration: true });
    },
    drop: (view: CodeModeTab) => placeInPip(view, false),
    openInPip: (view: CodeModeTab) => placeInPip(view, true),
  };
}
