import type { BaseNode } from '@repo/engine/nodes';
import type { CanvasSuggestion } from './continuation';
import type { ContextualCandidateInput } from './contextualCandidates';

export type ActionSpaceInput = Omit<ContextualCandidateInput, 'selectedId'> & {
  readonly selectedIds: readonly string[];
  /** Set only while one catalogue is being built, so every materialization
   * shares one revision hash. Absent afterwards: a rebase reads a fresh one. */
  readonly currentRevision?: () => string | undefined;
};

export const actionRevision = (input: ActionSpaceInput): string =>
  input.currentRevision?.() ?? input.doc.getRevision();

/** Page-wide count of elements already carrying this outcome. */
export interface OptionSupport {
  readonly siblings: number;
  readonly others: number;
}

/** A small recipe descriptor. Only bounded wire options are materialized for verification. */
export interface ActionOption {
  readonly id: string;
  readonly description: string;
  /** Options with the same key produce the identical document change. */
  readonly outcomeKey: string;
  /** Elements this outcome is derived from; empty for a preset. */
  readonly evidenceIds: readonly string[];
  readonly support?: OptionSupport;
  compile(id: string): CanvasSuggestion | null;
}
export interface ActionHead {
  readonly targetId: string;
  readonly operation: string;
  readonly options: readonly ActionOption[];
}

export const actionNodeEditable = (node: BaseNode): boolean => {
  const c = node.components;
  return (
    node.type !== 'slice' &&
    c.appearance.visible &&
    !c.appearance.locked &&
    !c.instance &&
    !c.componentSet &&
    !c.componentVariant &&
    !c.componentLayer
  );
};

/** Read-only references may be locked or component definitions; effective instance
 * values need a separate resolver and are deliberately unsupported here. */
export function actionReferenceAvailable(
  input: ActionSpaceInput,
  node: BaseNode,
): boolean {
  return [node, ...input.page.sceneGraph.getAncestors(node.id)].every(
    (entry) =>
      entry.components.appearance.visible && !entry.components.instance,
  );
}
