import {
  childrenOf,
  parentKey,
  parse,
  print,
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

/** `CrystalProjection.current()` keeps its immutable document identity until its revision moves. */
const canonicalText = new WeakMap<CrystalDocument, string>();

function fullTextOf(doc: CrystalDocument): string {
  let text = canonicalText.get(doc);
  if (text === undefined) {
    text = print(doc);
    canonicalText.set(doc, text);
  }
  return text;
}

export function windowView(
  doc: CrystalDocument,
  options: { pageId: string; focusIds: readonly string[]; maxChars: number },
): WindowView {
  // A small project is sent as its real, complete design.crystal. Large projects still use a
  // bounded view, but both paths originate from the same immutable CrystalDocument revision.
  const fullText = fullTextOf(doc);
  const result =
    fullText.length <= options.maxChars
      ? {
          text: fullText,
          includedIds: new Set(doc.nodes.keys()),
          collapsedIds: new Set<string>(),
        }
      : readWindow(doc, options);
  const parsed = parse(result.text, { mode: 'strict' });
  // The window is our own printer's output; a strict-parse failure is print/parse drift, not input.
  if (!parsed.ok) {
    const first = parsed.diagnostics[0];
    throw new Error(
      `window text does not re-parse: ${first ? first.message : 'unknown diagnostic'}`,
    );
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

/** The parent and sibling boundary immediately following the selected nodes. */
export function focusParent(
  doc: CrystalDocument,
  focusIds: readonly string[],
): {
  pageId: string;
  parentId: string | null;
  afterId: string;
  beforeId: string | null;
} | null {
  if (focusIds.length === 0) return null;
  const focus = focusIds.map((id) => doc.nodes.get(id));
  if (focus.some((node) => node === undefined)) return null;
  const first = focus[0]!;
  if (
    focus.some(
      (node) =>
        node!.pageId !== first.pageId || node!.parentId !== first.parentId,
    )
  )
    return null;
  const siblings = childrenOf(doc, parentKey(first.pageId, first.parentId));
  const selected = new Set(focusIds);
  const afterIndex = siblings.findLastIndex((id) => selected.has(id));
  if (afterIndex < 0) return null;
  return {
    pageId: first.pageId,
    parentId: first.parentId,
    afterId: siblings[afterIndex]!,
    beforeId: siblings[afterIndex + 1] ?? null,
  };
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
export function subtreeSpan(
  view: WindowView,
  id: string,
): { start: number; end: number } | null {
  if (!view.source.nodes.has(id)) return null;
  const collapse = (node: CrystalNode): boolean =>
    view.collapsedIds.has(node.id);
  const printed = printSubtree(view.source, id, indentOf(view.source, id), {
    collapse,
  });
  const start = view.printed.indexOf(printed);
  if (start < 0) return null;
  return { start, end: start + printed.length };
}
