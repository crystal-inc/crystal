/** The editor route and Home intent share the browser's one ESM graph. */
export const loadEditor = () => import('./primary');

export function requestEditor(): void {
  // A speculative failure is reported by the normal editor boundary on navigation.
  void loadEditor().catch(() => undefined);
}

/** Schedule independently linked parts between dashboard frames. Never gate navigation. */
export function warmEditorAfterPaint(
  parts: readonly (() => Promise<unknown>)[] = [
    () => import('./primary/Toolbar'),
    () => import('./primary/SidebarHomeView'),
    () => import('./primary/CanvasColumn'),
    () => import('@repo/renderer/render-core/RenderCoreCanvasEngine'),
    () => import('@/shared/markdown/MarkdownContent'),
    () => import('@/features/agent/ui/agentCanvasAnimations'),
    () => import('../ui/agent-chat/AgentChat'),
    () => import('../ui/editor/components/EditorCanvases'),
    loadEditor,
  ],
): () => void {
  let stopped = false;
  let index = 0;
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(next);
  });
  function next() {
    const load = parts[index++];
    if (!load || stopped) return;
    void load().then(
      () => {
        if (!stopped && index < parts.length)
          frame = requestAnimationFrame(next);
      },
      () => undefined,
    );
  }
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
  };
}
