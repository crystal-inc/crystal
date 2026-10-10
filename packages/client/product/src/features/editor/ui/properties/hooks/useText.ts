import { useSyncExternalStore } from 'react';
import {
  modeForNode,
  useTextEditScope,
  type TextEditScope,
} from '@/features/editor/core/text/editScope';
import {
  readTextNodeValues,
  resolveActiveTextEditorMarks,
  reduceTextNodeValues,
  type TextFieldValue,
  type TextValueRead,
} from '@/features/editor/core/text-creation-properties/textValueReader';
import {
  getActiveTextEditingContextSnapshot,
  subscribeActiveTextEditingContext,
} from '@/features/text-editor/activeContext';
import type { ResolvedSceneTarget } from '@repo/engine/scene';

export type { TextFieldValue };
export type TextHookResult = TextValueRead;

/**
 * React adapter around the framework-independent text reader.
 *
 * Scene subscriptions provide the selected nodes and the editing store provides
 * the active PM scope. All document walking, default handling, structural
 * equality, and cross-node reduction live in `textValueReader`.
 */
export function useText(
  targets: readonly ResolvedSceneTarget[],
): TextHookResult | null {
  const nodeIds = targets.flatMap(({ target }) =>
    target.kind === 'node' ? [target.nodeId] : [],
  );
  const scope = useTextEditScope(nodeIds);
  const activeContextSnapshot = useSyncExternalStore(
    subscribeActiveTextEditingContext,
    getActiveTextEditingContextSnapshot,
    getActiveTextEditingContextSnapshot,
  );

  const stableScope: TextEditScope = scope;
  const reads: TextValueRead[] = [];
  const activeContext = activeContextSnapshot.context;
  const activeEditorState = activeContextSnapshot.state;
  for (const { target, node } of targets) {
    const nodeMode =
      target.kind === 'node'
        ? modeForNode(stableScope, target.nodeId)
        : { kind: 'whole' as const };
    const activeSource =
      target.kind === 'node' &&
      activeContext?.nodeId === target.nodeId &&
      node.components.text?.doc === activeContext.fragment &&
      activeEditorState !== null &&
      nodeMode.kind !== 'whole'
        ? {
            doc: activeEditorState.doc,
            ...(nodeMode.kind === 'cursor'
              ? {
                  cursorMarks: resolveActiveTextEditorMarks(activeEditorState),
                }
              : {}),
          }
        : undefined;
    const read = readTextNodeValues(node, nodeMode, activeSource);
    if (read) reads.push(read);
  }
  return reduceTextNodeValues(reads);
}
