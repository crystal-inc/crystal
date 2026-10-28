import { useSyncExternalStore } from 'react';
import {
  useEditorSpace,
  type EditorPaneContent,
} from '../workspace/EditorSpaceContext';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { usePages } from './usePage';
import { useEditorTabs, useOptionalEditorTabsOwner } from './useEditorTabs';
import {
  useEditorTabActions,
  type SplitHalfChoice,
} from './useEditorTabActions';
import { editorTabAnchor, type EditorTab } from '../editor-tabs/editorTabs';
import type { CanvasResourceDescriptor } from '../editor-space/editorSpace';

/** One view a half of a split can show. */
export interface SplitPaneOption {
  readonly key: string;
  readonly kind: 'canvas' | 'browser';
  readonly title: string;
  /** The view this half shows now. */
  readonly current: boolean;
  readonly choice: SplitHalfChoice | null;
}

export interface SplitPaneControl {
  readonly kind: 'canvas' | 'browser';
  readonly title: string;
  readonly options: readonly SplitPaneOption[];
  readonly browserAvailable: boolean;
  choose(choice: SplitHalfChoice): void;
  close(): void;
}

const NO_METADATA = () => () => {};
const NO_TABS = () => () => {};

/** The split on screen and which half `paneId` is, when that half shows a view. */
export interface SplitPaneHalf {
  readonly split: EditorTab;
  readonly half: 'main' | 'second';
  readonly second: EditorPaneContent;
}

/**
 * Whether the half `paneId` (`main` or `side`) is half of the split on screen
 * and shows a view — `null` outside a split, outside the tab strip, and for a
 * half still choosing what goes there. Cheap enough for layout to ask.
 */
export function useSplitPaneHalf(paneId: string): SplitPaneHalf | null {
  const editor = useEditorSpace();
  const owner = useOptionalEditorTabsOwner();
  const snapshot = useSyncExternalStore(
    owner?.controller.subscribe ?? NO_TABS,
    () => owner?.controller.getSnapshot() ?? null,
  );
  const split = snapshot?.tabs.find((tab) => tab.id === snapshot.activeTabId);
  const pane =
    split?.resource.kind === 'split'
      ? editor?.getPaneForAnchor(editorTabAnchor(split))
      : undefined;
  const second =
    pane?.tabs.find(
      (content) =>
        content.adapter.descriptor.viewId === pane.activeViewId &&
        content.adapter.descriptor.resource.kind !== 'tools',
    ) ?? null;
  if (!split || split.resource.kind !== 'split' || !second) return null;
  return { split, half: paneId === 'main' ? 'main' : 'second', second };
}

/**
 * The control for one half of a split: what it shows, what else it could
 * show, and closing it. Needs the tab strip; ask `useSplitPaneHalf` first.
 */
export function useSplitPaneControl({
  split,
  half,
  second,
}: SplitPaneHalf): SplitPaneControl {
  const doc = useWorkspaceDoc();
  const { pages } = usePages();
  const { tabs } = useEditorTabs();
  const actions = useEditorTabActions();
  const secondTitle = useSyncExternalStore(
    second.adapter.subscribeMetadata ?? NO_METADATA,
    () => second.adapter.getMetadata?.().title || second.title || '',
  );
  if (split.resource.kind !== 'split') throw new Error('Not a split');
  const main = split.resource.primary;
  const secondResource = second.adapter.descriptor.resource;
  const secondPageId =
    secondResource.kind === 'canvas'
      ? (secondResource as CanvasResourceDescriptor).pageId
      : undefined;
  const secondIsBrowser = secondResource.kind !== 'canvas';
  const kind =
    half === 'main'
      ? main.kind
      : secondIsBrowser
        ? ('browser' as const)
        : ('canvas' as const);
  const title = half === 'main' ? split.title : secondTitle || 'View';

  const shows = (tab: EditorTab, inHalf: 'main' | 'second') =>
    inHalf === 'main'
      ? tab.resource.kind === main.kind &&
        (main.kind === 'canvas'
          ? tab.resource.kind === 'canvas' &&
            tab.resource.workspaceId === main.workspaceId &&
            tab.resource.pageId === main.pageId
          : tab.resource.kind === 'browser' &&
            tab.resource.contentViewId === main.contentViewId)
      : tab.resource.kind === 'canvas' &&
        tab.resource.workspaceId === doc.id &&
        tab.resource.pageId === secondPageId;
  const other = half === 'main' ? 'second' : 'main';
  const pageTab = (page: { id: string; name: string }): EditorTab =>
    tabs.find(
      (tab) =>
        tab.resource.kind === 'canvas' &&
        tab.resource.workspaceId === doc.id &&
        tab.resource.pageId === page.id,
    ) ?? {
      id: '',
      resource: { kind: 'canvas', workspaceId: doc.id, pageId: page.id },
      title: page.name,
    };
  const candidates: EditorTab[] = [
    ...pages.map(pageTab),
    ...tabs.filter((tab) => tab.resource.kind === 'browser'),
  ];
  const options: SplitPaneOption[] = [];
  // A browser beside Main has no tab of its own; it is still what is shown.
  if (half === 'second' && secondIsBrowser)
    options.push({
      key: second.adapter.descriptor.viewId,
      kind: 'browser',
      title,
      current: true,
      choice: null,
    });
  for (const tab of candidates) {
    // What the other half shows stays there.
    if (shows(tab, other)) continue;
    const current = shows(tab, half);
    options.push({
      key:
        tab.id ||
        `page:${tab.resource.kind === 'canvas' ? tab.resource.pageId : ''}`,
      kind: tab.resource.kind === 'browser' ? 'browser' : 'canvas',
      title: tab.title,
      current,
      choice: current ? null : { kind: 'tab', tab },
    });
  }
  return {
    kind,
    title,
    options,
    browserAvailable: actions.browserAvailable,
    choose: (choice) => actions.showInSplitHalf(split, half, choice),
    close: () => actions.closeSplitView(split, half),
  };
}

/*
 * Where a pane's own chrome wants its tile. A browser's toolbar is mounted by
 * the tab strip, outside the open document, so it offers a slot and the tile
 * is rendered from inside the document into it.
 */
const tileSlots = new Map<string, HTMLElement>();
const slotListeners = new Set<() => void>();
let slotsSnapshot: ReadonlyMap<string, HTMLElement> = new Map();
const publishSlots = () => {
  slotsSnapshot = new Map(tileSlots);
  for (const listener of slotListeners) listener();
};
const subscribeSlots = (listener: () => void) => {
  slotListeners.add(listener);
  return () => slotListeners.delete(listener);
};

const slotRefs = new Map<string, (element: HTMLElement | null) => void>();

/** A ref for the element a pane offers its split tile in; stable per pane. */
export function splitPaneTileSlot(paneId: string) {
  const existing = slotRefs.get(paneId);
  if (existing) return existing;
  const ref = (element: HTMLElement | null) => {
    if (!element) return;
    tileSlots.set(paneId, element);
    publishSlots();
    return () => {
      if (tileSlots.get(paneId) !== element) return;
      tileSlots.delete(paneId);
      publishSlots();
    };
  };
  slotRefs.set(paneId, ref);
  return ref;
}

/** The slots panes offer their split tiles in, by pane id. */
export function useSplitPaneTileSlots() {
  return useSyncExternalStore(subscribeSlots, () => slotsSnapshot);
}
