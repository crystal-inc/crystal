import { useReducer, useMemo, type ReactNode } from 'react'
import { PanelContext, type PanelContextValue } from '../context/PanelContext'

interface PanelProviderProps {
  side: 'left' | 'right'
  defaultWidth: number
  children: ReactNode
}

interface PanelState {
  collapsed: boolean
  width: number
}

type PanelAction =
  | { type: 'toggle' }
  | { type: 'resize'; width: number }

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

/** Provides panel state (collapsed, width, side) to compound children. */
export function PanelProvider({ side, defaultWidth, children }: PanelProviderProps) {
  const [state, dispatch] = useReducer(panelReducer, {
    collapsed: false,
    width: defaultWidth,
  })

  const value = useMemo<PanelContextValue>(
    () => ({
      state: { ...state, side },
      actions: {
        toggle: () => dispatch({ type: 'toggle' }),
        resize: (width: number) => dispatch({ type: 'resize', width }),
      },
      meta: {},
    }),
    [state, side],
  )

  return <PanelContext value={value}>{children}</PanelContext>
}
