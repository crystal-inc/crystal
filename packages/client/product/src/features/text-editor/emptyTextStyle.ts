import type { Mark } from 'prosemirror-model';
import type { WorkspaceDoc } from '@repo/workspace';

/**
 * The style an empty text is typed in. It has no character that could hold it,
 * and undo can empty a text and open it again after its editor is gone, so it
 * is kept with the document, for as long as its undo steps are.
 */
export interface EmptyTextStyle {
  read(): readonly Mark[] | undefined;
  keep(marks: readonly Mark[]): void;
}

const styles = new WeakMap<WorkspaceDoc, Map<string, readonly Mark[]>>();

export function emptyTextStyle(
  doc: WorkspaceDoc,
  nodeId: string,
): EmptyTextStyle {
  return {
    read: () => styles.get(doc)?.get(nodeId),
    keep(marks) {
      const kept = styles.get(doc) ?? new Map<string, readonly Mark[]>();
      styles.set(doc, kept.set(nodeId, marks));
    },
  };
}
