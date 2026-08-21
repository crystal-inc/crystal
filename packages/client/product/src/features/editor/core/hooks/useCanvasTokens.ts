import { useCanvasTokensStore } from '@/features/editor/core/stores/canvasTokens';

/** Whether the user asked for the canvas-side Tokens module. */
export function useCanvasTokensRequested(): boolean {
  return useCanvasTokensStore((state) => state.requested);
}

/** Stable commands for showing and dismissing the canvas-side Tokens module. */
export function useCanvasTokensActions() {
  const reveal = useCanvasTokensStore((state) => state.reveal);
  const dismiss = useCanvasTokensStore((state) => state.dismiss);
  return { reveal, dismiss } as const;
}
