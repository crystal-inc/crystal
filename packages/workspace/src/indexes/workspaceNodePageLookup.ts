import type { CompactDocument } from '@repo/engine/compact';

/** Compact IDs have at most one live owner. Workspace lookups report owners in page order. */
export function createCompactNodePageLookup(
  document: CompactDocument,
): (id: string) => readonly string[] {
  const pageOf = document.createNodePageLookup();
  return (id) => {
    const page = pageOf(id);
    return page === null ? [] : [page];
  };
}
