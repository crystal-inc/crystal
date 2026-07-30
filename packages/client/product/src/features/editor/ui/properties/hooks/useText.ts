import { useSyncExternalStore } from 'react';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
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
  const activeContextSnapshot = useSyncExternalStore(
    subscribeActiveTextEditingContext,
    getActiveTextEditingContextSnapshot,
    getActiveTextEditingContextSnapshot,
  );

  const stableScope: TextEditScope = scope;
  const reads: TextValueRead[] = [];
  const activeContext = activeContextSnapshot.context;
  const activeEditorState = activeContextSnapshot.state;
  for (const node of nodes) {
    const nodeMode = modeForNode(stableScope, node.id);
    const activeSource =
      activeContext?.nodeId === node.id &&
      activeEditorState !== null &&
      nodeMode.kind !== 'whole'
        ? {
            doc: activeEditorState.doc,
            ...(nodeMode.kind === 'cursor'
              ? {
                  cursorMarks:
                    resolveActiveTextEditorMarks(activeEditorState),
                }
              : {}),
          }
        : undefined;
    const read = readTextNodeValues(node, nodeMode, activeSource);
    if (read) reads.push(read);
  }
  return reduceTextNodeValues(reads);
}
