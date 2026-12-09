import type * as Y from 'yjs';
import { createStandaloneTextFragment } from './textDocFragment';
import type { TextDocParagraph, TextDocRun } from './buildTextDocFragment';

/**
 * Per-paragraph list metadata, one entry parallel to the `paragraphs` passed to
 * {@link buildTextListDocFragment}.
 *
 *  - `type`  — the paragraph's line kind. `plain` closes any open list and emits
 *    a top-level `paragraph`; `ordered` / `unordered` become list items.
 *  - `level` — 0-based nesting depth (0 = the outermost list level). A deeper
 *    level opens a nested list inside the previous item; a shallower level
 *    closes back up.
 *  - `startOffset` — the ordered-list start number for the first item of an
 *    `ordered` list (defaults to 1). Later items number consecutively; the
 *    renderer derives each item's number from its index + the list's `order`.
 */
export interface LineMeta {
  type: 'plain' | 'ordered' | 'unordered';
  level: number;
  startOffset?: number;
}

/**
 * Minimal PM-JSON node used while folding the flat sequence into nested lists.
 * Covers both container nodes (`content`) and text leaves (`text` + `marks`),
 * so the run mapping and the final doc fit without a cast. Mirrors the run shape
 * `buildTextDocFragment` builds from `TextDocRun`.
 */
interface Block {
  type: string;
  attrs?: Record<string, unknown>;
  content?: Block[];
  text?: string;
  marks?: TextDocRun['marks'];
}

/**
 * Build a `Y.XmlFragment` holding a PM text doc where paragraphs are wrapped in
 * `bullet_list` / `ordered_list` / `list_item` structure per their `LineMeta`.
 *
 * The list-aware sibling of `buildTextDocFragment`: it folds the flat
 * `(paragraph, LineMeta)` sequence into nested PM nodes — consecutive items of
 * the SAME kind at the SAME level share one list; a deeper level opens a nested
 * list inside the previous item; a shallower level closes back up; a `plain`
 * line closes every open list and emits a top-level `paragraph`. Each list item
 * keeps its paragraph's per-run marks intact (composes with the run grouping).
 *
 * Nesting can only deepen by ONE level at a time — a jump (e.g. 0 → 2 with no
 * level-1 item) is clamped to the current depth + 1, so a malformed indentation
 * sequence still produces a valid tree instead of an orphaned list.
 *
 * Maps the spec → nested PM-JSON, then delegates the standalone-fragment
 * materialization to `createStandaloneTextFragment` — the `textSchema` reference
 * stays in ONE place (mirrors `buildTextDocFragment`). No schema / CRDT / clone
 * change: list nodes already round-trip and clone.
 */
export function buildTextListDocFragment(
  paragraphs: ReadonlyArray<TextDocParagraph>,
  lines: ReadonlyArray<LineMeta>,
): Y.XmlFragment {
  const makeParagraph = (p: TextDocParagraph): Block => ({
    type: 'paragraph',
    ...(p.attrs ? { attrs: p.attrs } : {}),
    content: p.runs.map((run) => ({
      type: 'text',
      marks: run.marks,
      text: run.text,
    })),
  });

  const root: Block[] = [];
  // Parallel stacks: `listStack[d]` is the open list at depth d, `itemStack[d]`
  // its current (last-appended) list_item — the anchor a deeper list nests into.
  const listStack: { list: Block; kind: 'ordered' | 'unordered' }[] = [];
  const itemStack: Block[] = [];

  const closeTo = (depth: number): void => {
    while (listStack.length > depth) {
      listStack.pop();
      itemStack.pop();
    }
  };

  for (let i = 0; i < paragraphs.length; i++) {
    const meta = lines[i] ?? { type: 'plain' as const, level: 0 };
    const para = makeParagraph(paragraphs[i]!);

    if (meta.type === 'plain') {
      closeTo(0);
      root.push(para);
      continue;
    }

    const kind = meta.type;
    // Clamp: nesting may deepen by at most one beyond the current open depth,
    // so a skipped level can never orphan a list.
    const level = Math.max(
      0,
      Math.min(Math.floor(meta.level) || 0, listStack.length),
    );

    // Close anything deeper than the target level.
    closeTo(level + 1);

    // A kind switch at the same depth starts a fresh list.
    if (listStack.length === level + 1 && listStack[level]!.kind !== kind) {
      closeTo(level);
    }

    // Open a list at this depth if none is currently open there.
    if (listStack.length === level) {
      const list: Block =
        kind === 'ordered'
          ? {
              type: 'ordered_list',
              attrs: { order: meta.startOffset ?? 1 },
              content: [],
            }
          : { type: 'bullet_list', attrs: { bulletStyle: 'dot' }, content: [] };
      const parentContent = level === 0 ? root : itemStack[level - 1]!.content!;
      parentContent.push(list);
      listStack.push({ list, kind });
      itemStack.push(list); // placeholder; replaced with the real item below
    }

    const item: Block = {
      type: 'list_item',
      attrs: { listStyle: null, listSpacing: 0 },
      content: [para],
    };
    listStack[level]!.list.content!.push(item);
    itemStack[level] = item;
  }

  return createStandaloneTextFragment({ type: 'doc', content: root });
}
