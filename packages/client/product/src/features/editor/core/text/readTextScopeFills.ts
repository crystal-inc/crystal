import type { Mark } from 'prosemirror-model';
import {
  resolveTextRunFills,
  textFragmentToPmJson,
  textSchema,
  type BaseNode,
} from '@repo/engine/nodes';
import { equalFill, type Fill } from '@repo/paint';
import { reduceToMixed, type WithMixed } from '../utils/mixed';
import {
  walkTextRuns,
  walkTextParagraphs,
  type ActiveTextValueSource,
  type TextNodeReadMode,
} from '../text-creation-properties/textValueReader';

const EMPTY_FILLS: readonly Fill[] = [];

export function equalFillLists(
  left: readonly Fill[],
  right: readonly Fill[],
): boolean {
  return (
    left.length === right.length &&
    left.every((fill, index) => equalFill(fill, right[index]!))
  );
}

/** Resolve the same PM scope as typography, including unpublished stored marks. */
export function readTextScopeFills(
  node: BaseNode,
  mode: TextNodeReadMode,
  active?: ActiveTextValueSource,
): WithMixed<readonly Fill[]> {
  const defaults = node.components.fills?.fills ?? EMPTY_FILLS;
  const text = node.components.text;
  if (!text) return defaults;
  const doc =
    active?.doc ?? textSchema.nodeFromJSON(textFragmentToPmJson(text.doc));
  const values: Array<readonly Fill[]> = [];
  const read = (marks: readonly Mark[]) => {
    values.push(
      resolveTextRunFills(
        marks.map((mark) => ({ type: mark.type.name, attrs: mark.attrs })),
        defaults,
      ),
    );
  };
  if (mode.kind === 'cursor' && active?.cursorMarks) read(active.cursorMarks);
  else {
    walkTextRuns(doc, mode, read);
    if (mode.kind !== 'cursor')
      walkTextParagraphs(doc, mode, (paragraph) => {
        if (paragraph.content.size === 0) values.push(defaults);
      });
  }
  return reduceToMixed(values, defaults, equalFillLists);
}
