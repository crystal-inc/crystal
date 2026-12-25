import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';
import { createSharedResourceBudget } from '@repo/renderer';
import {
  createContext,
  use,
  useCallback,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createEditorSpaceStorage } from '../storage/editorSpaceStorage';
import { createEditorSpacePersistence } from '../editor-space/editorSpacePersistence';
import { useMountEffect } from '@repo/shared/react';
import { createEditorSpace } from '../editor-space/editorSpace';
import { createBrowserTabs } from '../browser/browserTabs';
import { getClientHost } from '@/platform';

export interface WorkArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const EMPTY_AREA: WorkArea = { x: 0, y: 0, width: 0, height: 0 };

export interface EditorSpacePersistence {
  readonly ownerId: string;
}

/** Main's command space, its saved views, the area its canvas works in and the browser tabs beside it. */
function useOwnedEditorSpace(
  space: ReturnType<typeof createEditorSpace>,
  persistence?: EditorSpacePersistence,
) {
  const tabsOwner = useOptionalEditorTabsOwner();
  const [resourceBudgets] = useState(createSharedResourceBudget);
  const [browserTabs] = useState(() =>
    createBrowserTabs(space, () => getClientHost().browser),
  );
  const [storage] = useState(() =>
    persistence ? createEditorSpaceStorage(persistence.ownerId) : null,
  );
  const [mainViews] = useState(
    () =>
      new Map(
        storage?.read()?.mainViews.map((view) => [view.key, view.viewState]) ??
          [],
      ),
  );
  // A mounted Main canvas's view state is read when it is needed, never on
  // every camera frame; its last state is kept in `mainViews` once it goes.
  const liveMainViews = useRef(new Map<string, () => unknown>());
  const mainViewState = (key: string) =>
    liveMainViews.current.get(key)?.() ?? mainViews.get(key);
  const persistenceOwner = useRef<ReturnType<
    typeof createEditorSpacePersistence
  > | null>(null);
  const getPersistenceOwner = () => {
    // Events and mount lifecycle own checkpoint creation; rendering never reads the live refs.
    if (!persistenceOwner.current)
      persistenceOwner.current = createEditorSpacePersistence(() =>
        storage?.write({
          mainViews: [
            ...new Set([...mainViews.keys(), ...liveMainViews.current.keys()]),
          ].map((key) => ({ key, viewState: mainViewState(key) })),
        }),
      );
    return persistenceOwner.current;
  };
  const checkpoint = () => getPersistenceOwner().request();
  const lifetime = useRef(0);
  const [workArea, setWorkArea] = useState(EMPTY_AREA);
  const mainFocus = () =>
    space.focus('main-canvas', { awaitRegistration: true });
  const getWorkspaceKey = () => {
    const snapshot = tabsOwner?.controller.getSnapshot();
    return (
      snapshot?.contextWorkspaceKey ?? snapshot?.contextWorkspaceId ?? undefined
    );
  };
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
  useMountEffect(() => {
    const owner = getPersistenceOwner();
    const generation = ++lifetime.current;
    // A hidden window may be closed without another chance to write.
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') owner.flush();
    };
    window.addEventListener('pagehide', owner.flush);
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => {
      owner.flush();
      window.removeEventListener('pagehide', owner.flush);
      document.removeEventListener('visibilitychange', flushWhenHidden);
      // React may replay a mount cleanup. Terminal disposal belongs to the actual lifetime.
      queueMicrotask(() => {
        if (lifetime.current !== generation) return;
        owner.dispose();
        browserTabs.closeAll();
      });
    };
  });
  return {
    space,
    mainFocus,
    getWorkspaceKey,
    persistenceEnabled: storage !== null,
    checkpoint,
    getMainViewState: mainViewState,
    /**
     * Main's view state for `key` is `capture()` while it is tracked; call
     * `changed` when it changes (cheap: the checkpoint reads it once changes
     * stop, a camera moving every frame included) and the returned release
     * when Main goes, which keeps its last state.
     */
    trackMainViewState: (key: string, capture: () => unknown) => {
      liveMainViews.current.set(key, capture);
      checkpoint();
      return {
        changed: () => getPersistenceOwner().defer(),
        release() {
          if (liveMainViews.current.get(key) !== capture) return;
          const last = capture();
          if (last !== undefined) mainViews.set(key, last);
          liveMainViews.current.delete(key);
          checkpoint();
        },
      };
    },
    resourceBudgets,
    browserTabs,
    workArea,
    publishWorkArea,
  };
}
const Context = createContext<ReturnType<typeof useOwnedEditorSpace> | null>(
  null,
);

/** Compose above Main navigation; standalone editors may supply their own command space. */
export function EditorSpaceProvider({
  space: supplied,
  children,
  persistence,
}: {
  persistence?: EditorSpacePersistence;
  space?: ReturnType<typeof createEditorSpace>;
  children: ReactNode;
}) {
  const [owned] = useState(createEditorSpace);
  const value = useOwnedEditorSpace(supplied ?? owned, persistence);
  return <Context value={value}>{children}</Context>;
}
export function useEditorSpace() {
  return use(Context);
}
