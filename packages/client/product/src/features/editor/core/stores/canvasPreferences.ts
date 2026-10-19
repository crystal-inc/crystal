import { create } from 'zustand';
import { deepFreeze } from '@repo/shared';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';

export type CanvasBackgroundPattern = 'dots' | 'plain';
export type CanvasAutocompleteSetting = 'off' | 'on';

export interface CanvasBackgroundPreferences {
  readonly pattern: CanvasBackgroundPattern;
  readonly color: string;
}

export interface CanvasPreferences {
  readonly background: CanvasBackgroundPreferences;
  readonly autocomplete: CanvasAutocompleteSetting;
  /** Optional devtools opt-out of style propagation while autocomplete is enabled. */
  readonly autocompletePropagation: boolean;
  /**
   * The Focus mode device each workspace last used, keyed by workspace id. Raw
   * strings: this store does not know the device catalogue, so the Focus mode
   * reader validates a value before using it.
   */
  readonly focusDevices: Readonly<Record<string, string>>;
}

interface CanvasPreferencesStore extends CanvasPreferences {
  setBackground(background: Partial<CanvasBackgroundPreferences>): void;
  setAutocomplete(setting: CanvasAutocompleteSetting): void;
  setAutocompletePropagation(enabled: boolean): void;
  setFocusDevice(workspaceId: string, device: string): void;
}

export const DEFAULT_CANVAS_PREFERENCES: CanvasPreferences = deepFreeze({
  background: {
    pattern: 'plain',
    color: DEFAULT_WORK_SURFACE_COLOR,
  },
  autocomplete: 'off',
  autocompletePropagation: true,
  focusDevices: {},
});

const PROPAGATION_CHOICE_VERSION = 2;

function persist(next: CanvasPreferences): CanvasPreferences {
  const frozen = deepFreeze(next);
  editorStorage.set(EDITOR_STORAGE_KEYS.canvasPreferences, {
    ...frozen,
    propagationChoiceVersion: PROPAGATION_CHOICE_VERSION,
  });
  return frozen;
}

function preferencesOf(state: CanvasPreferences): CanvasPreferences {
  return {
    background: state.background,
    autocomplete: state.autocomplete,
    autocompletePropagation: state.autocompletePropagation,
    focusDevices: state.focusDevices,
  };
}

export const useCanvasPreferencesStore = create<CanvasPreferencesStore>((set, get) => ({
  ...readCanvasPreferences(),
  setBackground: (partial) =>
    set(
      persist({
        ...preferencesOf(get()),
        background: { ...get().background, ...partial },
      }),
    ),
  setAutocomplete: (autocomplete) =>
    set(persist({ ...preferencesOf(get()), autocomplete })),
  setAutocompletePropagation: (autocompletePropagation) =>
    set(persist({ ...preferencesOf(get()), autocompletePropagation })),
  setFocusDevice: (workspaceId, device) =>
    set(
      persist({
        ...preferencesOf(get()),
        focusDevices: { ...get().focusDevices, [workspaceId]: device },
      }),
    ),
}));

/** The legacy `editor:canvasAutocomplete` mode (`off | local | jev`), read once and removed. */
function migrateLegacyAutocomplete(): CanvasAutocompleteSetting | null {
  const legacy = editorStorage.get<unknown>(EDITOR_STORAGE_KEYS.canvasAutocomplete, null);
  if (legacy === null) return null;
  editorStorage.remove(EDITOR_STORAGE_KEYS.canvasAutocomplete);
  return legacy === 'jev' || legacy === 'local' ? 'on' : 'off';
}

export function readCanvasPreferences(): CanvasPreferences {
  const stored = editorStorage.get<unknown>(
    EDITOR_STORAGE_KEYS.canvasPreferences,
    null,
  );
  const base = isStoredPreferences(stored) ? stored : DEFAULT_CANVAS_PREFERENCES;
  const explicitPropagationChoice =
    stored !== null &&
    typeof stored === 'object' &&
    'propagationChoiceVersion' in stored &&
    stored.propagationChoiceVersion === PROPAGATION_CHOICE_VERSION;
  const preferences: CanvasPreferences = {
    background: {
      pattern: base.background.pattern,
      color: base.background.color,
    },
    autocomplete: base.autocomplete === 'on' ? 'on' : 'off',
    // The old false was an experimental default, not an intentional user choice. Only a v2
    // preference can opt out after propagation becomes part of ordinary autocomplete.
    autocompletePropagation: explicitPropagationChoice
      ? base.autocompletePropagation === true
      : true,
    focusDevices: storedFocusDevices(stored),
  };
  const legacy = migrateLegacyAutocomplete();
  // The legacy key is gone after this read, so the migrated value must land in
  // the current key now or it would not survive the next load.
  if (legacy !== null) return persist({ ...preferences, autocomplete: legacy });
  return deepFreeze(preferences);
}

/** Own string-valued entries of a stored `focusDevices` object; anything else is dropped. */
function storedFocusDevices(stored: unknown): Record<string, string> {
  if (stored === null || typeof stored !== 'object') return {};
  const raw = (stored as { readonly focusDevices?: unknown }).focusDevices;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const devices: Record<string, string> = {};
  for (const [workspaceId, device] of Object.entries(raw)) {
    if (typeof device === 'string') devices[workspaceId] = device;
  }
  return devices;
}

function isStoredPreferences(
  value: unknown,
): value is Partial<CanvasPreferences> & { readonly background: CanvasBackgroundPreferences } {
  if (value === null || typeof value !== 'object') return false;
  const background = (value as { readonly background?: unknown }).background;
  if (background === null || typeof background !== 'object') return false;
  const candidate = background as Partial<CanvasBackgroundPreferences>;
  return (
    (candidate.pattern === 'dots' || candidate.pattern === 'plain') &&
    typeof candidate.color === 'string'
  );
}
