import { extractPartialRef } from './extractPartialRef';

/** Complete a pending reference, or insert one into a source selection. */
export function insertTokenReference(
  text: string,
  path: string,
  selection = { start: text.length, end: text.length },
): string {
  const before = text.slice(0, selection.start);
  const partial =
    selection.start === selection.end ? extractPartialRef(before) : null;
  const prefix = partial?.prefix ?? '{';
  const start = partial ? before.lastIndexOf(prefix) : selection.start;
  const reference = prefix === '{' ? `{${path}}` : `$${path}`;
  return `${text.slice(0, start)}${reference}${text.slice(selection.end)}`;
}
