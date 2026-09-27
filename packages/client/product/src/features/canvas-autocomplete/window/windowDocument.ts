import {
  childrenOf,
  parentKey,
  parse,
  printSubtree,
  readWindow,
  type CrystalDocument,
  type CrystalNode,
} from '@repo/crystal-format';
import { escapeMarkers } from './markers';

export interface WindowView {
  /** The exact text sent to the model (markers escaped). */
  readonly text: string;
  /** The raw printed window before marker escaping — spans are measured on this. */
  readonly printed: string;
  /** What the model saw: the window text re-parsed, collapsed nodes childless. Diff against this. */
  readonly doc: CrystalDocument;
  /** The document the window was printed FROM; with `collapsedIds` it reproduces `printed` byte for byte. */
  readonly source: CrystalDocument;
  readonly includedIds: ReadonlySet<string>;
  readonly collapsedIds: ReadonlySet<string>;
}

export function windowView(
  doc: CrystalDocument,
  options: { pageId: string; focusIds: readonly string[]; maxChars: number },
): WindowView {
  const result = readWindow(doc, options);
  const parsed = parse(result.text, { mode: 'strict' });
  // The window is our own printer's output; a strict-parse failure is print/parse drift, not input.
  if (!parsed.ok) {
    const first = parsed.diagnostics[0];
    throw new Error(`window text does not re-parse: ${first ? first.message : 'unknown diagnostic'}`);
  }
  return {
    text: escapeMarkers(result.text),
    printed: result.text,
    doc: parsed.doc,
    source: doc,
    includedIds: result.includedIds,
    collapsedIds: result.collapsedIds,
  };
}

/** The parent the FIM hole opens in, and the last sibling the hole follows. */
export function focusParent(
  doc: CrystalDocument,
  focusIds: readonly string[],
): { pageId: string; parentId: string | null; lastChildId: string } | null {
  const focus = focusIds.map((id) => doc.nodes.get(id)).find((n) => n !== undefined);
  if (!focus) return null;
  const siblings = childrenOf(doc, parentKey(focus.pageId, focus.parentId));
  const lastChildId = siblings[siblings.length - 1];
  if (lastChildId === undefined) return null;
  return { pageId: focus.pageId, parentId: focus.parentId, lastChildId };
}

/** `print` indents a page root by two levels (`<Crystal>`, `<Page>`) and each nesting level by two more spaces. */
function indentOf(doc: CrystalDocument, id: string): string {
  let depth = 2;
  let current = doc.nodes.get(id);
  while (current && current.parentId !== null) {
    depth += 1;
    current = doc.nodes.get(current.parentId);
  }
  return '  '.repeat(depth);
}

/**
 * Character span of `printSubtree(id)` inside the printed window. Printed from `source` with the
 * window's own collapse set, so a collapsed sibling's trailing "n children" comment is part of its
 * span (the re-parsed `doc` has lost it). The open tag carries the unique id, so the first match is
 * the node.
 */
export function subtreeSpan(view: WindowView, id: string): { start: number; end: number } | null {
  if (!view.source.nodes.has(id)) return null;
  const collapse = (node: CrystalNode): boolean => view.collapsedIds.has(node.id);
  const printed = printSubtree(view.source, id, indentOf(view.source, id), { collapse });
  const start = view.printed.indexOf(printed);
  if (start < 0) return null;
  return { start, end: start + printed.length };
}
