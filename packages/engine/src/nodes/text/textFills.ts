import type * as Y from 'yjs';
import { equalFill, type Fill } from '@repo/paint';
import { generateId } from '@repo/shared';
import { EditorState } from 'prosemirror-state';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from './schema';
import type { BaseNode, TextComponent } from '../types';
import { textBodyRevision } from './textBody';
import {
  cloneTextDocFragment,
  textFragmentToPmJson,
  type TextDocJson,
} from './textDocFragment';
import { resolveTextRange, type TextRange } from './textRange';

export interface TextFillRun {
  readonly from: number;
  readonly to: number;
  readonly fills: readonly Fill[];
  readonly inherited: boolean;
}

/** Absence inherits the node defaults; an explicit empty list paints no glyphs. */
export function resolveTextRunFills(
  marks:
    readonly { type: string; attrs?: Record<string, unknown> }[] | undefined,
  defaultFills: readonly Fill[],
): readonly Fill[] {
  return resolveTextFillMark(
    marks?.find((mark) => mark.type === 'fills'),
    defaultFills,
  );
}

/** Use the first fills mark a caller has already found while reading a run. */
export function resolveTextFillMark(
  mark: { attrs?: Record<string, unknown> } | undefined,
  defaultFills: readonly Fill[],
): readonly Fill[] {
  return mark === undefined
    ? defaultFills
    : (mark.attrs?.value as readonly Fill[]);
}

export function readTextFillRuns(
  fragment: Y.XmlFragment,
  defaultFills: readonly Fill[],
  range?: TextRange,
  reference = fragment,
): readonly TextFillRun[] {
  const doc = textSchema.nodeFromJSON(textFragmentToPmJson(fragment));
  const addressed =
    range === undefined
      ? { from: 0, to: doc.content.size }
      : resolveTextRange(reference, range);
  const from = Math.min(addressed.from, doc.content.size);
  const to = Math.min(addressed.to, doc.content.size);
  const runs: TextFillRun[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return;
    const mark = node.marks.find((mark) => mark.type.name === 'fills');
    runs.push({
      from: Math.max(from, pos),
      to: Math.min(to, pos + node.nodeSize),
      fills: mark === undefined ? defaultFills : (mark.attrs.value as Fill[]),
      inherited: mark === undefined,
    });
  });
  return runs;
}

/**
 * Texts read by `hasTextFillOverrides`. Owner: the text value, held weakly.
 * Validity: a value's body is edited in place at most until its graph rebuilds
 * the value, which the body revision tells apart.
 */
const textFillOverrides = new WeakMap<
  TextComponent,
  { readonly revision: number; readonly present: boolean }
>();

/** Whether any run of a text has fills of its own instead of its layer's. */
export function hasTextFillOverrides(text: TextComponent): boolean {
  const revision = textBodyRevision(text.doc);
  const known = textFillOverrides.get(text);
  if (known?.revision === revision) return known.present;
  const present = hasFillsMark(textFragmentToPmJson(text.doc));
  textFillOverrides.set(text, { revision, present });
  return present;
}

function hasFillsMark(node: TextDocJson): boolean {
  return (
    node.marks?.some((mark: { type: string }) => mark.type === 'fills') ===
      true || node.content?.some(hasFillsMark) === true
  );
}

export function readTextRangeFills(
  fragment: Y.XmlFragment,
  defaultFills: readonly Fill[],
  range?: TextRange,
  reference = fragment,
): readonly Fill[] | undefined {
  const runs = readTextFillRuns(fragment, defaultFills, range, reference);
  const first = runs[0]?.fills ?? defaultFills;
  // Empty paragraphs inherit the node default, even beside marked text.
  if (
    runs.length > 0 &&
    (first.length !== defaultFills.length ||
      !first.every((fill, index) => equalFill(fill, defaultFills[index]!)))
  ) {
    const doc = textSchema.nodeFromJSON(textFragmentToPmJson(fragment));
    const addressed =
      range === undefined
        ? { from: 0, to: doc.content.size }
        : resolveTextRange(reference, range);
    let emptyParagraph = false;
    doc.nodesBetween(
      Math.min(addressed.from, doc.content.size),
      Math.min(addressed.to, doc.content.size),
      (node) => {
        if (node.isTextblock && node.content.size === 0) emptyParagraph = true;
      },
    );
    if (emptyParagraph) return undefined;
  }
  return runs.every(
    (run) =>
      run.fills.length === first.length &&
      run.fills.every((fill, index) => equalFill(fill, first[index]!)),
  )
    ? first
    : undefined;
}

/** New authored lists own stable fill identities, including ranges. */
export function identifyTextFills(fills: readonly Fill[]): Fill[] {
  return fills.map((fill) => ({
    ...fill,
    referenceId: fill.referenceId ?? generateId(),
  }));
}

export function replaceTextRangeFills(
  fragment: Y.XmlFragment,
  fills: readonly Fill[],
  range?: TextRange,
  reference = fragment,
): void {
  const doc = textSchema.nodeFromJSON(textFragmentToPmJson(fragment));
  const addressed =
    range === undefined
      ? { from: 0, to: doc.content.size }
      : resolveTextRange(reference, range);
  const tr = EditorState.create({ schema: textSchema, doc }).tr.addMark(
    addressed.from,
    addressed.to,
    textSchema.marks.fills.create({ value: identifyTextFills(fills) }),
  );
  prosemirrorJSONToYXmlFragment(textSchema, tr.doc.toJSON(), fragment);
}

/** Mutate each effective run independently, retaining unrelated fill/mark data. */
export function mapTextRangeFills(
  fragment: Y.XmlFragment,
  defaultFills: readonly Fill[],
  range: TextRange,
  map: (fills: readonly Fill[]) => readonly Fill[],
  reference = fragment,
): void {
  const runs = readTextFillRuns(fragment, defaultFills, range, reference);
  const doc = textSchema.nodeFromJSON(textFragmentToPmJson(fragment));
  let tr = EditorState.create({ schema: textSchema, doc }).tr;
  for (const run of runs)
    tr = tr.addMark(
      run.from,
      run.to,
      textSchema.marks.fills.create({
        value: identifyTextFills(map(run.fills)),
      }),
    );
  prosemirrorJSONToYXmlFragment(textSchema, tr.doc.toJSON(), fragment);
}

export function clearTextFillOverrides(fragment: Y.XmlFragment): void {
  const doc = textSchema.nodeFromJSON(textFragmentToPmJson(fragment));
  const tr = EditorState.create({ schema: textSchema, doc }).tr.removeMark(
    0,
    doc.content.size,
    textSchema.marks.fills,
  );
  prosemirrorJSONToYXmlFragment(textSchema, tr.doc.toJSON(), fragment);
}

/** Isolate inherited paint for an explicitly addressed text binding scope. */
export function materializeTextFillScope(
  node: BaseNode,
  range: TextRange,
  reference = node.components.text!.doc,
): BaseNode {
  const text = node.components.text;
  if (text === undefined) return node;
  const doc = cloneTextDocFragment(text.doc);
  mapTextRangeFills(
    doc,
    node.components.fills?.fills ?? [],
    range,
    (fills) => fills,
    reference,
  );
  return {
    ...node,
    components: { ...node.components, text: { ...text, doc } },
  };
}
