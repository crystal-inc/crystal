import { useToolbarContext } from '../context/ToolbarContext'

export function useToolbarOrientation() {
  const { state } = useToolbarContext()
  return state.orientation
}
