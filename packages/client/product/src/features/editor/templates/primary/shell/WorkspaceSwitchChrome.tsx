import {
  createContext,
  use,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

interface ChromeSnapshot {
  workspaceKey: string;
  header: HTMLElement;
  back: { left: number; top: number } | null;
  tools: { row: HTMLElement; center: number; top: number } | null;
}

function createChromeHandoff() {
  let snapshot: ChromeSnapshot | null = null;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish(next: ChromeSnapshot | null) {
      if (snapshot === next) return;
      snapshot = next;
      for (const listener of listeners) listener();
    },
  };
}

const Context = createContext<{
  handoff: ReturnType<typeof createChromeHandoff>;
  workspaceKey: string;
} | null>(null);
const empty = () => null;
const noSubscription = () => () => {};

/** Shared by editor routes only, so leaving the editor drops the handoff. */
export function WorkspaceSwitchChromeProvider({
  workspaceKey,
  children,
}: {
  workspaceKey: string;
  children: ReactNode;
}) {
  const [handoff] = useState(createChromeHandoff);
  return <Context value={{ handoff, workspaceKey }}>{children}</Context>;
}

export function useWorkspaceSwitchChrome() {
  const scope = use(Context);
  const snapshot = useSyncExternalStore(
    scope?.handoff.subscribe ?? noSubscription,
    scope?.handoff.getSnapshot ?? empty,
  );
  return snapshot?.workspaceKey !== scope?.workspaceKey ? snapshot : null;
}

/** Keep a visual copy of shared controls while the outgoing document retires. */
export function useWorkspaceChromeCapture() {
  const scope = use(Context);
  const handoff = scope?.handoff;
  const workspaceKey = scope?.workspaceKey;
  const titlebarRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const titlebar = titlebarRef.current;
    const toolContainer = toolsRef.current;
    if (!titlebar || !handoff || !workspaceKey) return;
    handoff.publish(null);
    return () => {
      const header = titlebar.cloneNode(true) as HTMLElement;
      const backSelector = '[aria-label="Go to dashboard"]';
      const origin = titlebar.getBoundingClientRect();
      const back = titlebar
        .querySelector(backSelector)
        ?.getBoundingClientRect();
      header
        .querySelector<HTMLElement>(backSelector)
        ?.style.setProperty('visibility', 'hidden');
      // The toolbar row can remount when the active Page changes.
      const tools = toolContainer?.querySelector('[role="toolbar"]');
      const toolsRect = tools?.getBoundingClientRect();
      handoff.publish({
        workspaceKey,
        header,
        back: back
          ? { left: back.left - origin.left, top: back.top - origin.top }
          : null,
        tools:
          tools && toolsRect && !tools.closest('[inert]')
            ? {
                row: tools.cloneNode(true) as HTMLElement,
                center: toolsRect.left - origin.left + toolsRect.width / 2,
                top: toolsRect.top - origin.top,
              }
            : null,
      });
    };
  }, [handoff, workspaceKey]);
  return { titlebarRef, toolsRef };
}

export function useMountChromeSnapshot(
  snapshot: HTMLElement | null | undefined,
) {
  return useCallback(
    (element: HTMLDivElement | null) => {
      if (element && snapshot)
        element.replaceChildren(snapshot.cloneNode(true));
    },
    [snapshot],
  );
}
