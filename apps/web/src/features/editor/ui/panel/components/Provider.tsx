import { useReducer, useMemo, type ReactNode } from 'react'
import { useDebouncedCallback } from '@repo/shared/react'
import { PanelContext, type PanelContextValue } from '../context/PanelContext'

interface PanelProviderProps {
  side: 'left' | 'right'
  defaultWidth: number
  /** Lower bound for resize, in px. Default 200. */
  minWidth?: number
  /** Upper bound for resize, in px. Default 600. */
  maxWidth?: number
  /** Distance from the viewport edge to this panel, in px. Default 8. */
  offset?: number
  /** When set, width is read from / written to `localStorage[storageKey]`. */
  storageKey?: string
  children: ReactNode
}

const DEFAULT_MIN_WIDTH = 200
const DEFAULT_MAX_WIDTH = 600
const DEFAULT_OFFSET = 8
const PERSIST_DELAY_MS = 200

interface PanelState {
  collapsed: boolean
  width: number
}

type PanelAction =
  | { type: 'toggle' }
  | { type: 'resize'; width: number }

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

function panelReducer(state: PanelState, action: PanelAction): PanelState {
  switch (action.type) {
    case 'toggle':
      return { ...state, collapsed: !state.collapsed }
    case 'resize':
      return { ...state, width: action.width }
    default:
      console.warn(`PanelProvider: unknown action type "${(action as { type: string }).type}"`)
      return state
  }
}

/** Reads a persisted width, falling back to `defaultWidth`. Always clamped. */
function initialWidth(
  storageKey: string | undefined,
  defaultWidth: number,
  min: number,
  max: number,
): number {
  if (storageKey) {
    try {
      const raw = window.localStorage.getItem(storageKey)
      const parsed = raw == null ? NaN : Number(raw)
      if (Number.isFinite(parsed)) return clamp(parsed, min, max)
    } catch {
      // localStorage unavailable (private mode / SSR) — fall through to default.
    }
  }
  return clamp(defaultWidth, min, max)
}

/** Provides panel state (collapsed, width, side) to compound children. */
export function PanelProvider({
  side,
  defaultWidth,
  minWidth = DEFAULT_MIN_WIDTH,
  maxWidth = DEFAULT_MAX_WIDTH,
  offset = DEFAULT_OFFSET,
  storageKey,
  children,
}: PanelProviderProps) {
  const [state, dispatch] = useReducer(panelReducer, undefined, () => ({
    collapsed: false,
    width: initialWidth(storageKey, defaultWidth, minWidth, maxWidth),
  }))

  // Debounced persistence. The hook keeps the callback in a ref, so the timer
  // always reads the latest committed width — no need to thread the value in.
  // `schedulePersist` is referentially stable across renders.
  const { trigger: schedulePersist } = useDebouncedCallback(() => {
    if (!storageKey) return
    try {
      window.localStorage.setItem(storageKey, String(state.width))
    } catch {
      // Ignore quota / unavailable storage.
    }
  }, PERSIST_DELAY_MS)

  const value = useMemo<PanelContextValue>(
    () => ({
      state: { ...state, side, offset },
      actions: {
        toggle: () => dispatch({ type: 'toggle' }),
        // Single write path — clamp here so no consumer can set an out-of-range
        // width, then schedule a persist (fires once the drag settles).
        resize: (width: number) => {
          dispatch({ type: 'resize', width: clamp(width, minWidth, maxWidth) })
          schedulePersist()
        },
      },
      meta: {},
    }),
    [state, side, offset, minWidth, maxWidth, schedulePersist],
  )

  return <PanelContext value={value}>{children}</PanelContext>
}
