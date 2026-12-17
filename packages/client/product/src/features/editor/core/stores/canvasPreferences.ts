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
  /** Programs animate on the canvas; off, each draws its first frame. */
  readonly programAnimation: boolean;
}

interface CanvasPreferencesStore extends CanvasPreferences {
  /** Programs play whatever `programAnimation` says, until the user picks a mode this session. Never saved. */
  readonly programAnimationHeld: boolean;
  /** The user picked a mode this session: holds no longer apply. Never saved. */
  readonly programAnimationPicked: boolean;
  /** Holds programs playing on the canvas now open (the welcome canvas); answers its release. */
  holdProgramAnimation(): () => void;
  setBackground(background: Partial<CanvasBackgroundPreferences>): void;
  setProgramAnimation(enabled: boolean): void;
}

export const DEFAULT_CANVAS_PREFERENCES: CanvasPreferences = deepFreeze({
  background: {
    pattern: 'plain',
    color: DEFAULT_WORK_SURFACE_COLOR,
  },
  programAnimation: true,
});

function persist(next: CanvasPreferences): CanvasPreferences {
  const frozen = deepFreeze(next);
  editorStorage.set(EDITOR_STORAGE_KEYS.canvasPreferences, frozen);
  return frozen;
}

function preferencesOf(state: CanvasPreferences): CanvasPreferences {
  return {
    background: state.background,
    programAnimation: state.programAnimation,
  };
}

/** Whether programs animate on the canvas: the saved mode, or a hold over it. */
export function programsAnimate(state: CanvasPreferencesStore): boolean {
  return state.programAnimation || state.programAnimationHeld;
}

/** Holds now active. */
let holds = 0;

export const useCanvasPreferencesStore = create<CanvasPreferencesStore>(
  (set, get) => ({
    ...readCanvasPreferences(),
    programAnimationHeld: false,
    programAnimationPicked: false,
    holdProgramAnimation: () => {
      if (get().programAnimationPicked) return () => {};
      holds += 1;
      set({ programAnimationHeld: true });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds -= 1;
        if (holds === 0) set({ programAnimationHeld: false });
      };
    },
    setBackground: (partial) =>
      set(
        persist({
          ...preferencesOf(get()),
          background: { ...get().background, ...partial },
        }),
      ),
    // The user's pick ends every hold, now and for the rest of the session.
    setProgramAnimation: (programAnimation) =>
      set({
        ...persist({ ...preferencesOf(get()), programAnimation }),
        programAnimationHeld: false,
        programAnimationPicked: true,
      }),
  }),
);

export function readCanvasPreferences(): CanvasPreferences {
  const stored = editorStorage.get<unknown>(
    EDITOR_STORAGE_KEYS.canvasPreferences,
    null,
  );
  const base = isStoredPreferences(stored)
    ? stored
    : DEFAULT_CANVAS_PREFERENCES;
  const preferences: CanvasPreferences = {
    background: {
      pattern: base.background.pattern,
      color: base.background.color,
    },
    // Absent before the setting existed: programs animate.
    programAnimation: base.programAnimation !== false,
  };
  return deepFreeze(preferences);
}

function isStoredPreferences(
  value: unknown,
): value is Partial<CanvasPreferences> & {
  readonly background: CanvasBackgroundPreferences;
} {
  if (value === null || typeof value !== 'object') return false;
  const background = (value as { readonly background?: unknown }).background;
  if (background === null || typeof background !== 'object') return false;
  const candidate = background as Partial<CanvasBackgroundPreferences>;
  return (
    (candidate.pattern === 'dots' || candidate.pattern === 'plain') &&
    typeof candidate.color === 'string'
  );
}
