import { usePanelContext } from '../context/PanelContext'

/** Returns current panel width and resize action from context. */
export function usePanelResize() {
  const { state, actions } = usePanelContext()
  return { width: state.width, resize: actions.resize }
}
