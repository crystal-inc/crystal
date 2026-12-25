import { useCanvasAccessibilityStore } from '@/features/editor/core/accessibility/canvasAccessibilityStore';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';
import { useEditorChromeStore } from '@/features/editor/core/stores/editorChrome';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';
import { appShellStorage } from '@/shared/app-shell/storage/appShellStorage';
import { APP_SHELL_STORAGE_KEYS } from '@/shared/app-shell/storage/keys';

/** Restores editor preferences that must not leak between cheap E2E scenario resets. */
export function resetE2EEditorStorageBaseline(): void {
  editorStorage.remove(EDITOR_STORAGE_KEYS.sidebarView);
  editorStorage.remove(EDITOR_STORAGE_KEYS.sidebarWidth);
  editorStorage.remove(EDITOR_STORAGE_KEYS.sidebarTasksWidth);
  editorStorage.remove(EDITOR_STORAGE_KEYS.sidebarLayersWidth);
  editorStorage.remove(EDITOR_STORAGE_KEYS.sidebarTokensWidth);
  editorStorage.remove(EDITOR_STORAGE_KEYS.inspectorWidth);
  editorStorage.remove(EDITOR_STORAGE_KEYS.inspectorCollapsed);
  appShellStorage.remove(APP_SHELL_STORAGE_KEYS.sidebarWidth);
  editorStorage.remove(EDITOR_STORAGE_KEYS.workSpaceWidth);
  editorStorage.remove(EDITOR_STORAGE_KEYS.agentsPanelWidth);
  editorStorage.removePrefix(EDITOR_STORAGE_KEYS.tokensPanelCollapsed);
  editorStorage.removePrefix(EDITOR_STORAGE_KEYS.workSpaceView);
  editorStorage.remove(EDITOR_STORAGE_KEYS.sidebarCollapsed);
  editorStorage.set(
    EDITOR_STORAGE_KEYS.canvasPreferences,
    DEFAULT_CANVAS_PREFERENCES,
  );
  useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);

  // Specs reach the layer rows and the canvas options without opening a card.
  useEditorChromeStore.getState().update({
    sidebarOpen: true,
    headerOpen: true,
    layersOpen: true,
    canvasOptionsOpen: true,
  });

  // The mirror is the E2E transport itself, so its per-editor preference is
  // intentionally part of the E2E baseline rather than removed.
  useCanvasAccessibilityStore.getState().setEnabled(true);
}
