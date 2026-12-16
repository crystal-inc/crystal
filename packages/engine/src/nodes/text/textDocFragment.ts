import * as Y from 'yjs';
import {
  absolutePositionToRelativePosition,
  initProseMirrorDoc,
  prosemirrorJSONToYXmlFragment,
  relativePositionToAbsolutePosition,
  yXmlFragmentToProsemirrorJSON,
} from 'y-prosemirror';
import { textSchema } from './schema';
import { jsonEqual } from '../../utils/equality';

/** PM-JSON document shape, as produced by `yXmlFragmentToProsemirrorJSON`. */
export type TextDocJson = ReturnType<typeof yXmlFragmentToProsemirrorJSON>;

export interface TextRelativeRange {
  readonly from: Y.RelativePosition;
  readonly to: Y.RelativePosition;
}

export interface TextAbsoluteRange {
  readonly from: number;
  readonly to: number;
}

/**
 * Hydrate PM-JSON into a `Y.XmlFragment` using the canonical `textSchema`.
 *
 * The SINGLE schema-bound write path: every text round-trip in the engine
 * (importers building a doc from a spec (`buildTextDocFragment`), `cloneNode`
 * deep-cloning a text component, and `SceneGraph` attaching a temp fragment into
 * the live workspace `Y.Doc`) funnels through here, so the `textSchema`
 * reference lives in exactly one place instead of being re-imported at each call
 * site. The target fragment must already be attached to a `Y.Doc` (y-prosemirror
 * needs the doc to materialize content into the fragment).
 */
export function hydrateTextFragment(
  target: Y.XmlFragment,
  docJson: TextDocJson,
): void {
  prosemirrorJSONToYXmlFragment(textSchema, docJson, target);
}

/**
 * Read a `Y.XmlFragment`'s content back out as canonical PM-JSON: the JSON
 * `textSchema` itself would write for the same document.
 *
 * Yjs reports a run's formatting in the order the body GAINED it, not in schema
 * order: a span fill resolved from a Token after the run's typography marks
 * comes back after them. It also splits a run wherever an equal formatting
 * value was written as a separate object. ProseMirror sorts marks by schema rank
 * and joins equal neighbouring text, so without both repairs one document has
 * two JSON spellings, and the native scene snapshot, which hashes the body and
 * refuses a non-canonical one, refuses it.
 */
export function textFragmentToPmJson(fragment: Y.XmlFragment): TextDocJson {
  const json = yXmlFragmentToProsemirrorJSON(fragment);
  // Absence is the normal wrapping policy. Keep legacy/default document bytes
  // stable while preserving explicitly authored balance/pretty paragraphs.
  const pending = [json];
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === 'paragraph' && node.attrs?.textWrapStrategy === 'wrap')
      delete node.attrs.textWrapStrategy;
    if (node.content)
      node.content = canonicalInlineContent(node.content as PmJsonNode[]);
    for (const child of node.content ?? []) pending.push(child);
  }
  return json;
}

interface PmJsonMark {
  type: string;
  attrs?: Record<string, unknown>;
}

interface PmJsonNode {
  type: string;
  text?: string;
  marks?: PmJsonMark[];
  content?: PmJsonNode[];
}

/** Schema order: the order ProseMirror keeps a text node's marks in. */
const MARK_RANK = new Map(
  Object.keys(textSchema.marks).map((name, rank) => [name, rank]),
);

function markRank(mark: PmJsonMark): number {
  // A mark the schema does not know sorts last, in the order it was read.
  return MARK_RANK.get(mark.type) ?? Number.MAX_SAFE_INTEGER;
}

function canonicalInlineContent(content: PmJsonNode[]): PmJsonNode[] {
  const result: PmJsonNode[] = [];
  for (const node of content) {
    if (node.type === 'text' && node.marks) {
      if (node.marks.length > 1)
        node.marks = node.marks
          .map((mark, index) => ({ mark, index }))
          .sort(
            (left, right) =>
              markRank(left.mark) - markRank(right.mark) ||
              left.index - right.index,
          )
          .map(({ mark }) => mark);
      if (node.marks.length === 0) delete node.marks;
    }
    const previous = result[result.length - 1];
    if (
      previous?.type === 'text' &&
      node.type === 'text' &&
      jsonEqual(previous.marks ?? [], node.marks ?? [])
    ) {
      previous.text = `${previous.text ?? ''}${node.text ?? ''}`;
      continue;
    }
    result.push(node);
  }
  return result;
}

/**
 * Materialize a STANDALONE `Y.XmlFragment` (in its own throwaway `Y.Doc`) from
 * PM-JSON. The shape importers and `cloneTextDocFragment` reach for when they
 * need a detached, ready-to-attach text doc; `SceneGraph.addNode` round-trips it
 * into the workspace `Y.Doc` when the node lands.
 */
export function createStandaloneTextFragment(
  docJson: TextDocJson,
): Y.XmlFragment {
  const doc = new Y.Doc();
  const fragment = doc.get('text-doc', Y.XmlFragment);
  hydrateTextFragment(fragment, docJson);
  return fragment;
}

/**
 * Deep-clone an existing text-doc fragment into a fresh standalone fragment.
 *
 * `Y.XmlFragment` is a Yjs type with internal CRDT refs: it can't be
 * `structuredClone`'d (throws `DataCloneError`) and can't be shared by reference
 * (a Y type has exactly one parent). So the clone round-trips through PM-JSON
 * into a new fragment. Used by `cloneNode` for a text component's `doc`.
 */
export function cloneTextDocFragment(source: Y.XmlFragment): Y.XmlFragment {
  return createStandaloneTextFragment(textFragmentToPmJson(source));
}

/** Copy `source`'s content into an empty fragment the caller already owns. */
export function copyTextDocFragmentInto(
  target: Y.XmlFragment,
  source: Y.XmlFragment,
): Y.XmlFragment {
  hydrateTextFragment(target, textFragmentToPmJson(source));
  return target;
}

/** Capture a PM range as Yjs-relative endpoints that survive concurrent edits. */
export function captureTextRelativeRange(
  fragment: Y.XmlFragment,
  range: TextAbsoluteRange,
): TextRelativeRange {
  const { doc, mapping } = initProseMirrorDoc(fragment, textSchema);
  const from = Math.max(0, Math.min(range.from, doc.content.size));
  const to = Math.max(from, Math.min(range.to, doc.content.size));
  return Object.freeze({
    from: absolutePositionToRelativePosition(from, fragment, mapping),
    to: absolutePositionToRelativePosition(to, fragment, mapping),
  });
}

/** Resolve previously captured relative endpoints against the latest fragment. */
export function resolveTextRelativeRange(
  fragment: Y.XmlFragment,
  range: TextRelativeRange,
): TextAbsoluteRange | null {
  const doc = fragment.doc;
  if (!doc) return null;
  const { mapping } = initProseMirrorDoc(fragment, textSchema);
  const from = relativePositionToAbsolutePosition(
    doc,
    fragment,
    range.from,
    mapping,
  );
  const to = relativePositionToAbsolutePosition(
    doc,
    fragment,
    range.to,
    mapping,
  );
  if (from === null || to === null) return null;
  return Object.freeze({ from: Math.min(from, to), to: Math.max(from, to) });
}
