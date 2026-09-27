export interface Dismissals {
  has(pageId: string, key: string): boolean;
  add(pageId: string, key: string): void;
  reset(): void;
}

/** Escape silences one canonical patch on one page for as long as the document stays open. */
export function createDismissals(): Dismissals {
  const byPage = new Map<string, Set<string>>();
  return {
    has: (pageId, key) => byPage.get(pageId)?.has(key) ?? false,
    add(pageId, key) {
      const set = byPage.get(pageId) ?? new Set<string>();
      byPage.set(pageId, set);
      set.add(key);
    },
    reset: () => byPage.clear(),
  };
}
