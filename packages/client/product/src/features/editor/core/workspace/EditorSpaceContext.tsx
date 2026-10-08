import {
  createContext,
  use,
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { createEditorPaneLayout } from '../editor-space/editorPaneLayout';
import { useMountEffect } from '@repo/shared/react';
import {
  createEditorSpace,
  type EditorContentAdapter,
} from '../editor-space/editorSpace';

export interface EditorPaneContent {
  readonly adapter: EditorContentAdapter;
  readonly render: ReactNode;
  readonly title?: string;
  close(): void;
}
export interface EditorPane {
  readonly id: string;
  readonly tabs: readonly EditorPaneContent[];
  readonly activeViewId: string | null;
  readonly hidden: boolean;
}
export interface WorkArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const EMPTY_AREA: WorkArea = { x: 0, y: 0, width: 0, height: 0 };
const ContentContext = createContext<{
  active: boolean;
  outlet: HTMLElement | null;
} | null>(null);
export function useEditorContentMount() {
  return use(ContentContext);
}
export function EditorContentPresentation({
  children,
}: {
  children: ReactNode;
}) {
  const mount = useEditorContentMount();
  return mount
    ? mount.active && mount.outlet
      ? createPortal(children, mount.outlet)
      : null
    : children;
}

/** Tabs own canonical content, while an outlet owns only the currently visible runtime. */
function useOwnedEditorSpace(space: ReturnType<typeof createEditorSpace>) {
  const [layoutOwner] = useState(createEditorPaneLayout);
  const layout = useSyncExternalStore(
    layoutOwner.subscribe,
    layoutOwner.getSnapshot,
  );
  const [panes, setPanes] = useState<readonly EditorPane[]>([]);
  // Live view ownership, not a derived cache. Lifetime ends only on explicit close or product teardown.
  const owners = useRef(new Map<string, EditorPaneContent>());
  const [outlets, setOutlets] = useState<ReadonlyMap<string, HTMLElement>>(
    new Map(),
  );
  const [workArea, setWorkArea] = useState(EMPTY_AREA);
  const mainFocus = () =>
    space.focus('main-canvas', { awaitRegistration: true });
  const open = (content: EditorPaneContent) => {
    const { viewId, paneId } = content.adapter.descriptor;
    if (owners.current.has(viewId))
      throw new Error(`Editor tab ${viewId} is already open`);
    owners.current.set(viewId, content);
    layoutOwner.restore();
    mainFocus();
    setPanes((previous) => {
      const pane = previous.find((value) => value.id === paneId);
      const next: EditorPane = {
        id: paneId,
        tabs: [...(pane?.tabs ?? []), content],
        activeViewId: viewId,
        hidden: false,
      };
      return pane
        ? previous.map((value) => (value.id === paneId ? next : value))
        : [...previous, next];
    });
  };
  const select = (viewId: string) => {
    const content = owners.current.get(viewId);
    if (!content || content.adapter.signal.aborted) return;
    setPanes((previous) =>
      previous.map((pane) =>
        pane.id === content.adapter.descriptor.paneId
          ? { ...pane, activeViewId: viewId, hidden: false }
          : pane,
      ),
    );
    space.focus(viewId, { awaitRegistration: true });
  };
  const close = (viewId?: string) => {
    const id = viewId ?? panes.find((pane) => pane.id === 'side')?.activeViewId;
    if (!id) return;
    const content = owners.current.get(id);
    if (!content) return;
    if (
      panes.find((pane) => pane.id === content.adapter.descriptor.paneId)?.tabs
        .length === 1
    )
      layoutOwner.restore();
    if (space.getFocusedViewId() === id) {
      const pane = panes.find((value) => value.tabs.includes(content));
      const siblings = pane?.tabs.filter((tab) => tab !== content) ?? [];
      const replacement =
        siblings[
          Math.min(pane?.tabs.indexOf(content) ?? 0, siblings.length - 1)
        ];
      if (replacement && layoutOwner.getSnapshot().maximizedPaneId === pane?.id)
        space.focus(replacement.adapter.descriptor.viewId, {
          awaitRegistration: true,
        });
      else mainFocus();
    }
    owners.current.delete(id);
    content.close();
    setPanes((previous) =>
      previous
        .map((pane) => {
          if (!pane.tabs.includes(content)) return pane;
          const index = pane.tabs.indexOf(content);
          const tabs = pane.tabs.filter((tab) => tab !== content);
          return {
            ...pane,
            tabs,
            activeViewId:
              pane.activeViewId === id
                ? (tabs[Math.min(index, tabs.length - 1)]?.adapter.descriptor
                    .viewId ?? null)
                : pane.activeViewId,
          };
        })
        .filter((pane) => pane.tabs.length > 0),
    );
  };
  const hide = (paneId = 'side') => {
    if (layoutOwner.getSnapshot().maximizedPaneId === paneId)
      layoutOwner.restore();
    mainFocus();
    setPanes((previous) =>
      previous.map((pane) =>
        pane.id === paneId ? { ...pane, hidden: true } : pane,
      ),
    );
  };
  const show = (paneId = 'side') =>
    setPanes((previous) =>
      previous.map((pane) =>
        pane.id === paneId ? { ...pane, hidden: false } : pane,
      ),
    );
  const publishOutlet = useCallback(
    (paneId: string, outlet: HTMLElement | null) =>
      setOutlets((previous) => {
        if ((previous.get(paneId) ?? null) === outlet) return previous;
        const next = new Map(previous);
        if (outlet) next.set(paneId, outlet);
        else next.delete(paneId);
        return next;
      }),
    [],
  );
  const publishWorkArea = useCallback(
    (area: WorkArea) =>
      setWorkArea((previous) =>
        previous.x === area.x &&
        previous.y === area.y &&
        previous.width === area.width &&
        previous.height === area.height
          ? previous
          : area,
      ),
    [],
  );
  useMountEffect(() => () => {
    for (const content of owners.current.values()) content.close();
    owners.current.clear();
  });
  const sidePane = panes.find((pane) => pane.id === 'side');
  const side =
    sidePane && !sidePane.hidden
      ? (sidePane.tabs.find(
          (tab) => tab.adapter.descriptor.viewId === sidePane.activeViewId,
        ) ?? null)
      : null;
  const maximize = (paneId = 'side') => {
    const pane = panes.find((value) => value.id === paneId);
    if (!pane || pane.hidden || !pane.activeViewId) return;
    layoutOwner.maximize(paneId);
    space.focus(pane.activeViewId, { awaitRegistration: true });
  };
  return {
    maximize,
    restore: layoutOwner.restore,
    side,
    sidePane,
    layout,
    layoutOwner,
    panes,
    outlets,
    open,
    select,
    close,
    hide,
    show,
    focus: space.focus,
    space,
    workArea,
    publishWorkArea,
    publishOutlet,
  };
}
const Context = createContext<ReturnType<typeof useOwnedEditorSpace> | null>(
  null,
);

/** Compose above Main navigation; standalone editors may supply their own command space. */
export function EditorSpaceProvider({
  space: supplied,
  children,
}: {
  space?: ReturnType<typeof createEditorSpace>;
  main?: EditorContentAdapter;
  children: ReactNode;
}) {
  const [owned] = useState(createEditorSpace);
  const value = useOwnedEditorSpace(supplied ?? owned);
  return (
    <Context value={value}>
      {children}
      {value.panes.flatMap((pane) =>
        pane.tabs.map((tab) => (
          <ContentContext
            key={tab.adapter.descriptor.viewId}
            value={{
              active:
                !pane.hidden &&
                pane.activeViewId === tab.adapter.descriptor.viewId,
              outlet: value.outlets.get(pane.id) ?? null,
            }}
          >
            {tab.render}
          </ContentContext>
        )),
      )}
    </Context>
  );
}
export function useEditorSpace() {
  return use(Context);
}
