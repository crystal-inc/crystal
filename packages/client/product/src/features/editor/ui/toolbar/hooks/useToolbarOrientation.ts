import { useToolbarContext } from '../context/ToolbarContext';

/** Returns the current toolbar orientation from context. */
export function useToolbarOrientation() {
  const { state } = useToolbarContext();
  return state.orientation;
}
