import { isInputOwnedEvent, matchesShortcut } from '@repo/shared';
import { isSceneSelectionEditable } from '../selection/selectionEditDecision';
import { readCanvasSelectionOperation } from '../operations/interactive/canvasSelectionOperation';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useCallback, useRef } from 'react';
import { useKeyDown, useMountEffect } from '@repo/shared/react';
import {
  PROTOTYPE_MODE_SHORTCUT,
  SHORTCUTS,
} from '@/features/editor/core/constants';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { startSelectedFillSampling } from '../eyedropper/startSelectedFillSampling';
import { hasColorSamplingShortcutScope } from '../eyedropper/colorSamplingShortcutScope';
import { useToolStore } from '../stores/tools';
import { usePropertiesPanelModeStore } from '../stores/propertiesPanelMode';
import { useActiveTool } from './useTool';
import { useSampledTokenEditor } from './useSampledTokenEditor';

/** Registers global keyboard shortcuts for tool switching. */
export function useToolShortcuts() {
  const space = useEditorSpace()?.space;
  const localCanvas = useOptionalCanvasSession();
  const getCanvas = useCallback(() => {
    // A played prototype is not being edited: no canvas for a key to act on.
    if (useToolStore.getState().presenting) return null;
    return space ? space.getFocusedCanvasSession() : (localCanvas ?? undefined);
  }, [space, localCanvas]);
  const { setTool, setSubTool } = useActiveTool();
  const { editor, createFromSample } = useSampledTokenEditor();
  const cancelRef = useRef<(() => void) | null>(null);
  useMountEffect(() => () => cancelRef.current?.());
  const sample = useCallback(() => {
    const canvas = getCanvas();
    if (canvas === null || canvas?.main === false) return false;
    cancelRef.current?.();
    cancelRef.current = startSelectedFillSampling(createFromSample);
    return cancelRef.current !== null;
  }, [createFromSample, getCanvas]);
  useKeyDown(
    useCallback(
      (e: KeyboardEvent) => {
        if (
          !isApplePlatform ||
          isInputOwnedEvent(e) ||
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
        if (isInputOwnedEvent(e) || e.repeat || e.isComposing) return;
        if (matchesShortcut(e, { key: 'i' })) {
          e.preventDefault();
          if (!hasColorSamplingShortcutScope()) sample();
          return;
        }

        const canvas = getCanvas();
        if (canvas === null) return;
        if (matchesShortcut(e, PROTOTYPE_MODE_SHORTCUT)) {
          e.preventDefault();
          usePropertiesPanelModeStore.getState().toggle();
          return;
        }

        const match = SHORTCUTS.find((s) => matchesShortcut(e, s));
        if (match) {
          e.preventDefault();
          if (match.action && match.scope !== 'document') {
            const source = readCanvasSelectionOperation(canvas);
            if (
              !source ||
              !isSceneSelectionEditable(
                source.selection,
                source.context,
                match.scope === 'selection-lock' ? 'admit' : 'refuse',
              )
            )
              return;
          }
          match.onSelect?.(canvas);
          if (!match.action) {
            if (match.subTool) setSubTool(match.tool, match.subTool);
            else setTool(match.tool);
          }
        }
      },
      [setTool, setSubTool, sample, getCanvas],
    ),
  );
  return editor;
}
