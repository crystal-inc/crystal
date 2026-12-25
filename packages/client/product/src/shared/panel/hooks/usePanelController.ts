import { useMemo, useReducer, useRef } from 'react';
import { useDebouncedCallback } from '@repo/shared/react';
import type { PanelContextValue } from '../context/PanelContext';
import { clampPanelSize, type PanelSide } from '../geometry';

export interface PanelPersistence {
  storage: {
    get<T>(key: string, fallback: T): T;
    set<T>(key: string, value: T): void;
  };
  sizeKey?: string;
  collapsedKey?: string;
}

export interface PanelControllerOptions {
  side: PanelSide;
  defaultSize: number;
  defaultCollapsed?: boolean;
  initialCollapsed?: boolean;
  minSize?: number;
  maxSize?: number;
  offset?: number;
  topOffset?: number;
  persistence?: PanelPersistence;
}

export interface PanelControllerValue extends Omit<
  PanelContextValue,
  'actions'
> {
  actions: PanelContextValue['actions'] & { reset(): void };
}

const DEFAULT_MIN_SIZE = 200;
const DEFAULT_MAX_SIZE = 600;
const DEFAULT_OFFSET = 8;
const PERSIST_DELAY_MS = 200;

interface PanelState {
  collapsed: boolean;
  size: number;
}

type PanelAction =
  | { type: 'setCollapsed'; collapsed: boolean }
  | { type: 'resize'; size: number }
  | { type: 'reset'; collapsed: boolean; size: number };

/**
 * A size in whole pixels: the edge a panel shares with its neighbour is a
 * one-pixel line, which a fraction from the pointer would blur across two.
 */
function panelSize(size: number, min: number, max: number): number {
  return clampPanelSize(Math.round(size), min, max);
}

function panelReducer(state: PanelState, action: PanelAction): PanelState {
  switch (action.type) {
    case 'setCollapsed':
      return { ...state, collapsed: action.collapsed };
    case 'resize':
      return { ...state, size: action.size };
    case 'reset':
      return { collapsed: action.collapsed, size: action.size };
    default:
      console.warn(
        `usePanelController: unknown action type "${(action as { type: string }).type}"`,
      );
      return state;
  }
}

function initialSize(
  storage: PanelPersistence['storage'] | undefined,
  sizeKey: string | undefined,
  defaultSize: number,
  min: number,
  max: number,
): number {
  const stored =
    storage && sizeKey
      ? storage.get<number>(sizeKey, defaultSize)
      : defaultSize;
  return panelSize(Number.isFinite(stored) ? stored : defaultSize, min, max);
}

export function usePanelController({
  side,
  defaultSize,
  defaultCollapsed = false,
  initialCollapsed,
  minSize = DEFAULT_MIN_SIZE,
  maxSize = DEFAULT_MAX_SIZE,
  offset = DEFAULT_OFFSET,
  topOffset = offset,
  persistence,
}: PanelControllerOptions): PanelControllerValue {
  const storage = persistence?.storage;
  const sizeKey = persistence?.sizeKey;
  const collapsedKey = persistence?.collapsedKey;
  const [state, dispatch] = useReducer(panelReducer, undefined, () => ({
    collapsed:
      initialCollapsed ??
      (storage && collapsedKey
        ? storage.get(collapsedKey, defaultCollapsed)
        : defaultCollapsed),
    size: initialSize(storage, sizeKey, defaultSize, minSize, maxSize),
  }));
  const collapsedRef = useRef(state.collapsed);
  const sizeRef = useRef(state.size);

  const { trigger: schedulePersist, flush: flushPersist } =
    useDebouncedCallback(() => {
      if (!storage || !sizeKey) return;
      storage.set(sizeKey, sizeRef.current);
    }, PERSIST_DELAY_MS);

  return useMemo<PanelControllerValue>(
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
        resize: (size: number) => {
          const nextSize = panelSize(size, minSize, maxSize);
          sizeRef.current = nextSize;
          dispatch({ type: 'resize', size: nextSize });
          schedulePersist();
        },
        reset: () => {
          const size = clampPanelSize(defaultSize, minSize, maxSize);
          collapsedRef.current = defaultCollapsed;
          sizeRef.current = size;
          dispatch({ type: 'reset', collapsed: defaultCollapsed, size });
          if (storage && collapsedKey) {
            storage.set(collapsedKey, defaultCollapsed);
          }
          if (storage && sizeKey) storage.set(sizeKey, size);
        },
        // Pointer-up is the semantic end of a resize. Persist there so closing
        // the panel before the debounce elapses cannot discard the final size.
        endResize: flushPersist,
      },
      meta: { minSize, maxSize },
    }),
    [
      state,
      side,
      offset,
      topOffset,
      minSize,
      maxSize,
      storage,
      sizeKey,
      collapsedKey,
      defaultCollapsed,
      defaultSize,
      schedulePersist,
      flushPersist,
    ],
  );
}
