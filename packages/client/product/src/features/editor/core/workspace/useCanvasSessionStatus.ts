import { useStore } from 'zustand';
import type { CanvasSession } from './canvasSession';

export function useCanvasSessionStatus(session: CanvasSession) {
  return useStore(
    session.binding.state.rendererStatus,
    (state) => state.status,
  );
}
