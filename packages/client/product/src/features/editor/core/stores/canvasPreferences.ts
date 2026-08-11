import { create } from 'zustand';
import { deepFreeze } from '@repo/shared';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';

export type CanvasBackgroundPattern = 'dots' | 'plain';

export interface CanvasBackgroundPreferences {
  readonly pattern: CanvasBackgroundPattern;
  readonly color: string;
}

export interface CanvasPreferences {
  readonly background: CanvasBackgroundPreferences;
}

interface CanvasPreferencesStore extends CanvasPreferences {
  setBackground(background: Partial<CanvasBackgroundPreferences>): void;
}

export const DEFAULT_CANVAS_PREFERENCES: CanvasPreferences = deepFreeze({
  background: {
    pattern: 'plain',
    color: DEFAULT_WORK_SURFACE_COLOR,
  },
});

export const useCanvasPreferencesStore = create<CanvasPreferencesStore>((set, get) => ({
  ...readCanvasPreferences(),
  setBackground: (partial) => {
    const next = deepFreeze({
      background: {
        ...get().background,
        ...partial,
      },
    });
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasPreferences, next);
    set(next);
  },
}));

function readCanvasPreferences(): CanvasPreferences {
  const stored = editorStorage.get<unknown>(
    EDITOR_STORAGE_KEYS.canvasPreferences,
    null,
  );
  if (!isCanvasPreferences(stored)) return DEFAULT_CANVAS_PREFERENCES;
  return deepFreeze({
    background: {
      pattern: stored.background.pattern,
      color: stored.background.color,
    },
  });
}

function isCanvasPreferences(value: unknown): value is CanvasPreferences {
  if (value === null || typeof value !== 'object') return false;
  const background = (value as { readonly background?: unknown }).background;
  if (background === null || typeof background !== 'object') return false;
  const candidate = background as Partial<CanvasBackgroundPreferences>;
  return (
    (candidate.pattern === 'dots' || candidate.pattern === 'plain') &&
    typeof candidate.color === 'string'
  );
}
