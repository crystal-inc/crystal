/** Generic pane geometry, independent of resource, document, and runtime ownership. */
export interface EditorPaneLayout {
  readonly shares: Readonly<Record<string, number>>;
  readonly maximizedPaneId: string | null;
}
export function createEditorPaneLayout(initial?: EditorPaneLayout) {
  let snapshot: EditorPaneLayout = initial ?? {
    shares: { main: 2 / 3, side: 1 / 3 },
    maximizedPaneId: null,
  };
  const listeners = new Set<() => void>();
  const publish = (next: EditorPaneLayout) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    resizePair(leading: string, trailing: string, trailingShare: number) {
      if (!Number.isFinite(trailingShare) || snapshot.maximizedPaneId !== null)
        return;
      const total =
        (snapshot.shares[leading] ?? 0) + (snapshot.shares[trailing] ?? 0);
      const share = Math.min(total, Math.max(0, trailingShare));
      if (snapshot.shares[trailing] === share) return;
      publish({
        ...snapshot,
        shares: {
          ...snapshot.shares,
          [leading]: total - share,
          [trailing]: share,
        },
      });
    },
    maximize(paneId: string) {
      if (snapshot.maximizedPaneId === paneId) return;
      publish({ ...snapshot, maximizedPaneId: paneId });
    },
    restore() {
      if (snapshot.maximizedPaneId === null) return;
      publish({ ...snapshot, maximizedPaneId: null });
    },
  };
}
