import { usePanelContext } from '../context/PanelContext'

export function usePanelResize() {
  const { state, actions } = usePanelContext()
  return { width: state.width, resize: actions.resize }
}
