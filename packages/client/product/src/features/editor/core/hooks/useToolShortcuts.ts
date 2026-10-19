import { isSceneSelectionEditable } from '../selection/selectionEditDecision';
import { useSelectionStore } from '../stores/selection';
import { useCallback, useRef } from 'react';
import { useKeyDown, useMountEffect } from '@repo/shared/react';
import { SHORTCUTS } from '@/features/editor/core/constants';
import {
  matchesShortcut,
  isTypingInInput,
  isApplePlatform,
} from '@/shared/utils/keyboard';
import { startSelectedFillSampling } from '../eyedropper/startSelectedFillSampling';
import { hasColorSamplingShortcutScope } from '../eyedropper/colorSamplingShortcutScope';
import { useActiveTool } from './useTool';
import { useSampledTokenEditor } from './useSampledTokenEditor';

/** Registers global keyboard shortcuts for tool switching. */
export function useToolShortcuts() {
  const { setTool, setSubTool } = useActiveTool();
  const { editor, createFromSample } = useSampledTokenEditor();
  const cancelRef = useRef<(() => void) | null>(null);
  useMountEffect(() => () => cancelRef.current?.());
  const sample = useCallback(() => {
    cancelRef.current?.();
    cancelRef.current = startSelectedFillSampling(createFromSample);
    return cancelRef.current !== null;
  }, [createFromSample]);
  useKeyDown(
    useCallback(
      (e: KeyboardEvent) => {
        if (
          !isApplePlatform ||
          e.defaultPrevented ||
          e.repeat ||
          e.isComposing ||
          hasColorSamplingShortcutScope() ||
          e.key.toLowerCase() !== 'c' ||
          !e.ctrlKey ||
          e.metaKey ||
          e.shiftKey ||
          e.altKey
        )
          return;
        if (sample()) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      [sample],
    ),
    true,
    true,
  );

  useKeyDown(
    useCallback(
      (e: KeyboardEvent) => {
        if (
          e.defaultPrevented ||
          e.repeat ||
          e.isComposing ||
          isTypingInInput(e.target)
        )
          return;
        if (
          e.key.toLowerCase() === 'i' &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.shiftKey
        ) {
          e.preventDefault();
          if (!hasColorSamplingShortcutScope()) sample();
          return;
        }

        const match = SHORTCUTS.find((s) => matchesShortcut(e, s));
        if (match) {
          e.preventDefault();
          if (
            match.action &&
            match.scope !== 'document' &&
            !isSceneSelectionEditable(useSelectionStore.getState().selection)
          )
            return;
          match.onSelect?.();
          if (!match.action) {
            if (match.subTool) setSubTool(match.tool, match.subTool);
            else setTool(match.tool);
          }
        }
      },
      [setTool, setSubTool, sample],
    ),
  );
  return editor;
}
