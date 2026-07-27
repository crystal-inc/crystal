import { useReducer, useMemo, type ReactNode } from 'react';
import { useDebouncedCallback } from '@repo/shared/react';
import { editorStorage } from '@/features/editor/core/storage/editorStorage';
import { PanelContext, type PanelContextValue } from '../context/PanelContext';

interface PanelProviderProps {
  side: 'left' | 'right';
  defaultWidth: number;
  /** Lower bound for resize, in px. Default 200. */
  minWidth?: number;
  /** Upper bound for resize, in px. Default 600. */
  maxWidth?: number;
  /** Distance from the viewport edge to this panel, in px. Default 8. */
  offset?: number;
  /** Distance from the viewport top, in px. Defaults to `offset`. */
  topOffset?: number;
  /** `false` drops the panel's own glass (plain transparent shell) so a shared
   *  glass tray can sit behind it; `true` (default) = its own frosted card. */
  ownGlass?: boolean;
  /** When set, width is read from / written to the editor storage seam under
   *  this key (see `editorStorage`). */
  storageKey?: string;
  /** When set, the collapsed flag is read from / written to the editor storage
   *  seam under this key. Needed whenever the provider itself can unmount (the
   *  right inspector does) — without it, remounting silently re-expands a panel
   *  the user had hidden. */
  collapseStorageKey?: string;
  children: ReactNode;
}

const DEFAULT_MIN_WIDTH = 200;
const DEFAULT_MAX_WIDTH = 600;
const DEFAULT_OFFSET = 8;
const PERSIST_DELAY_MS = 200;

interface PanelState {
  collapsed: boolean;
  width: number;
}

type PanelAction = { type: 'toggle' } | { type: 'resize'; width: number };

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

function panelReducer(state: PanelState, action: PanelAction): PanelState {
  switch (action.type) {
    case 'toggle':
      return { ...state, collapsed: !state.collapsed };
    case 'resize':
      return { ...state, width: action.width };
    default:
      console.warn(
        `PanelProvider: unknown action type "${(action as { type: string }).type}"`,
      );
      return state;
  }
}

/** Reads a persisted width, falling back to `defaultWidth`. Always clamped. */
function initialWidth(
  storageKey: string | undefined,
  defaultWidth: number,
  min: number,
  max: number,
): number {
  const stored = storageKey
    ? editorStorage.get<number>(storageKey, defaultWidth)
    : defaultWidth;
  return clamp(Number.isFinite(stored) ? stored : defaultWidth, min, max);
}

/** Provides panel state (collapsed, width, side) to compound children. */
export function PanelProvider({
  side,
  defaultWidth,
  minWidth = DEFAULT_MIN_WIDTH,
  maxWidth = DEFAULT_MAX_WIDTH,
  offset = DEFAULT_OFFSET,
  topOffset = offset,
  ownGlass = true,
  storageKey,
  collapseStorageKey,
  children,
}: PanelProviderProps) {
  const [state, dispatch] = useReducer(panelReducer, undefined, () => ({
    collapsed: collapseStorageKey
      ? editorStorage.get(collapseStorageKey, false)
      : false,
    width: initialWidth(storageKey, defaultWidth, minWidth, maxWidth),
  }));

  // Debounced persistence. The hook keeps the callback in a ref, so the timer
  // always reads the latest committed width — no need to thread the value in.
  // `schedulePersist` is referentially stable across renders.
  const { trigger: schedulePersist } = useDebouncedCallback(() => {
    if (!storageKey) return;
    editorStorage.set(storageKey, state.width);
  }, PERSIST_DELAY_MS);

  const value = useMemo<PanelContextValue>(
    () => ({
      state: { ...state, side, offset, topOffset, ownGlass },
      actions: {
        // Collapse persists eagerly (not debounced) — it's a single discrete
        // click, and the provider may unmount right after it.
        toggle: () => {
          dispatch({ type: 'toggle' });
          if (collapseStorageKey) {
            editorStorage.set(collapseStorageKey, !state.collapsed);
          }
        },
        // Single write path — clamp here so no consumer can set an out-of-range
        // width, then schedule a persist (fires once the drag settles).
        resize: (width: number) => {
          dispatch({ type: 'resize', width: clamp(width, minWidth, maxWidth) });
          schedulePersist();
        },
      },
      meta: {},
    }),
    [
      state,
      side,
      offset,
      topOffset,
      ownGlass,
      minWidth,
      maxWidth,
      collapseStorageKey,
      schedulePersist,
    ],
  );

  return <PanelContext value={value}>{children}</PanelContext>;
}
