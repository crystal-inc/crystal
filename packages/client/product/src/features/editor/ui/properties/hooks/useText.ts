import { useMemo } from 'react';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import {
  modeForNode,
  useTextEditScope,
  type TextEditScope,
} from '@/features/editor/core/text/editScope';
import {
  readTextNodeValues,
  reduceTextNodeValues,
  type TextFieldValue,
  type TextValueRead,
} from '@/features/editor/core/text-creation-defaults/textValueReader';

export type { TextFieldValue };
export type TextHookResult = TextValueRead;

/**
 * React adapter around the framework-independent text reader.
 *
 * Scene subscriptions provide the selected nodes and the editing store provides
 * the active PM scope. All document walking, default handling, structural
 * equality, and cross-node reduction live in `textValueReader`.
 */
export function useText(ids: readonly string[]): TextHookResult | null {
  const nodes = useSceneNodes(ids);
  const scope = useTextEditScope(ids);

  const scopeKind = scope.kind;
  const scopeNodeId = scope.kind === 'whole' ? null : scope.nodeId;
  const scopeFrom = scope.kind === 'range' ? scope.from : null;
  const scopeTo = scope.kind === 'range' ? scope.to : null;
  const scopePos = scope.kind === 'cursor' ? scope.pos : null;

  return useMemo(() => {
    const stableScope: TextEditScope =
      scopeKind === 'whole'
        ? { kind: 'whole' }
        : scopeKind === 'range'
          ? {
              kind: 'range',
              nodeId: scopeNodeId!,
              from: scopeFrom!,
              to: scopeTo!,
            }
          : {
              kind: 'cursor',
              nodeId: scopeNodeId!,
              pos: scopePos!,
            };

    const reads: TextValueRead[] = [];
    for (const node of nodes) {
      const read = readTextNodeValues(
        node,
        modeForNode(stableScope, node.id),
      );
      if (read) reads.push(read);
    }
    return reduceTextNodeValues(reads);
  }, [nodes, scopeKind, scopeNodeId, scopeFrom, scopeTo, scopePos]);
}
