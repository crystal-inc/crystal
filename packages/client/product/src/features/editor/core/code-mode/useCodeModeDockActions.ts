import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';
import {
  mainViewResource,
  sameViewResource,
  type EditorTab,
  type EditorViewResource,
  type SplitSide,
} from '../editor-tabs/editorTabs';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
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

export function useCodeModeDockActions(
  activateDesign?: (tab: EditorTab) => void,
) {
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
    const candidates = codeModeTabs(
      owner.getDockLayout(),
      editor.codeBrowserTabs.map(({ adapter }) => adapter.descriptor.viewId),
      new Set(
        tabs
          ?.getSnapshot()
          .tabs.filter(isCodeDesignTab)
          .map(({ id }) => id),
      ),
    );
    owner.placeViewInPip(normalized, keepTab, candidates);
  };

  return {
    showCurrentCanvas() {
      owner?.selectView(CODE_CANVAS_TAB);
    },
    closePip() {
      owner?.closePip();
    },
    closeActiveTab() {
      const tab = owner?.getMainView();
      if (!tab || tab.id === null) return;
      if (tab.kind === 'browser') editor?.closeCodeBrowser(tab.id);
      else editor?.closeCodeDesignTab(tab.id);
    },
    closeDesignTab(id: string) {
      editor?.closeCodeDesignTab(id);
    },
    navigateDesign(tab: EditorTab) {
      if (!owner || !activateDesign) return;
      const main = owner.getMainView();
      const pip = owner.getPipView();
      const oldBase = owner.getDockLayout().canvasSourceId;
      if (
        main.kind === 'design' &&
        pip?.kind === 'design' &&
        (pip.id ?? oldBase) === tab.id
      ) {
        owner.selectView(pip);
        return;
      }
      if (
        oldBase === tab.id &&
        (main.kind !== 'design' || main.id === null) &&
        (pip?.kind !== 'design' || pip.id === null)
      )
        return;
      const visibleCanvas = main.kind === 'design' ? main : pip;
      if (visibleCanvas?.kind === 'design' && visibleCanvas.id === tab.id)
        return;
      if (
        main.kind === 'design' &&
        main.id !== null &&
        pip?.kind === 'design' &&
        pip.id === null &&
        oldBase
      ) {
        owner.showPageWithBaseCanvasInPiP(tab.id);
        return;
      }
      activateDesign(tab);
      owner.setCanvasSource(tab.id);
      if (main.kind === 'design' && main.id !== null)
        owner.selectView(CODE_CANVAS_TAB);
      else if (pip?.kind === 'design' && pip.id !== null)
        owner.updateCanvasPiP();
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
    openInSplit(view: CodeModeTab, side: SplitSide) {
      if (!editor || owner?.getMode() !== 'code') return;
      if (view.kind === 'design') {
        const tab = designTab(view.id);
        if (isCodeDesignTab(tab))
          editor.openCanvasBeside(tab.resource, tab.title, side);
        return;
      }
      const browser =
        view.id === null
          ? editor.presentation?.content
          : editor.codeBrowserTabs.find(
              ({ adapter }) => adapter.descriptor.viewId === view.id,
            );
      if (browser?.copyBrowserToPane)
        editor.openViewBeside({ side, create: browser.copyBrowserToPane });
    },
    drop: (view: CodeModeTab) => placeInPip(view, false),
    openInPip: (view: CodeModeTab) => placeInPip(view, true),
  };
}
