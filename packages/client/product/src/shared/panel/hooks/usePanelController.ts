import { useMemo, useReducer, useRef } from 'react';
import { useDebouncedCallback } from '@repo/shared/react';
import type { PanelContextValue } from '../context/PanelContext';

export interface PanelPersistence {
  storage: {
    get<T>(key: string, fallback: T): T;
    set<T>(key: string, value: T): void;
  };
  widthKey?: string;
  collapsedKey?: string;
}

export interface PanelControllerOptions {
  side: 'left' | 'right';
  defaultWidth: number;
  defaultCollapsed?: boolean;
  minWidth?: number;
  maxWidth?: number;
  offset?: number;
  topOffset?: number;
  persistence?: PanelPersistence;
}

const DEFAULT_MIN_WIDTH = 200;
const DEFAULT_MAX_WIDTH = 600;
const DEFAULT_OFFSET = 8;
const PERSIST_DELAY_MS = 200;

interface PanelState {
  collapsed: boolean;
  width: number;
}

type PanelAction =
  | { type: 'setCollapsed'; collapsed: boolean }
  | { type: 'resize'; width: number };

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

function panelReducer(state: PanelState, action: PanelAction): PanelState {
  switch (action.type) {
    case 'setCollapsed':
      return { ...state, collapsed: action.collapsed };
    case 'resize':
      return { ...state, width: action.width };
    default:
      console.warn(
        `usePanelController: unknown action type "${(action as { type: string }).type}"`,
      );
      return state;
  }
}

function initialWidth(
  storage: PanelPersistence['storage'] | undefined,
  widthKey: string | undefined,
  defaultWidth: number,
  min: number,
  max: number,
): number {
  const stored =
    storage && widthKey
      ? storage.get<number>(widthKey, defaultWidth)
      : defaultWidth;
  return clamp(Number.isFinite(stored) ? stored : defaultWidth, min, max);
}

export function usePanelController({
  side,
  defaultWidth,
  defaultCollapsed = false,
  minWidth = DEFAULT_MIN_WIDTH,
  maxWidth = DEFAULT_MAX_WIDTH,
  offset = DEFAULT_OFFSET,
  topOffset = offset,
  persistence,
}: PanelControllerOptions): PanelContextValue {
  const storage = persistence?.storage;
  const widthKey = persistence?.widthKey;
  const collapsedKey = persistence?.collapsedKey;
  const [state, dispatch] = useReducer(panelReducer, undefined, () => ({
    collapsed:
      storage && collapsedKey
        ? storage.get(collapsedKey, defaultCollapsed)
        : defaultCollapsed,
    width: initialWidth(storage, widthKey, defaultWidth, minWidth, maxWidth),
  }));
  const collapsedRef = useRef(state.collapsed);

  const { trigger: schedulePersist } = useDebouncedCallback(() => {
    if (!storage || !widthKey) return;
    storage.set(widthKey, state.width);
  }, PERSIST_DELAY_MS);

  return useMemo<PanelContextValue>(
    () => ({
      state: { ...state, side, offset, topOffset },
      actions: {
        toggle: () => {
          const collapsed = !collapsedRef.current;
          collapsedRef.current = collapsed;
          dispatch({ type: 'setCollapsed', collapsed });
          if (storage && collapsedKey) {
            storage.set(collapsedKey, collapsed);
          }
        },
        resize: (width: number) => {
          dispatch({ type: 'resize', width: clamp(width, minWidth, maxWidth) });
          schedulePersist();
        },
      },
      meta: { minWidth, maxWidth },
    }),
    [
      state,
      side,
      offset,
      topOffset,
      minWidth,
      maxWidth,
      storage,
      collapsedKey,
      schedulePersist,
    ],
  );
}
