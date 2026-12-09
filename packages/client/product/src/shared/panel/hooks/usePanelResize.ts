import { usePanelContext } from '../context/PanelContext';

/** Returns current panel size and resize action from context. */
export function usePanelResize() {
  const { state, actions } = usePanelContext();
  return { size: state.size, resize: actions.resize };
}
