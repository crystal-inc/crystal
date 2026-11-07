import { useRendererStatus } from '@/features/editor/core/hooks/useRendererStatus';
import { EditorFailureScreen } from '@/features/editor/ui/status/EditorFailureScreen';

/**
 * Visible, typed fatal state for the canvas. render-core is the sole renderer —
 * if it can't load / init, loses an unrecoverable WebGL context, or (native)
 * latches its host dead, there is no fallback backend. Instead of a silent black
 * canvas this overlay tells the user the canvas is unavailable. The document is
 * untouched (render-core is read-only over the scene), so this is a rendering
 * outage — reloading re-attempts the backend.
 *
 * Mounted by the shell layout rather than inside `Editor.Canvas`, and this is
 * the reason: the canvas is one full-window `z-0` layer, and a positioned
 * element carrying a z-index opens its own stacking context. Everything inside
 * it therefore paints at the shell's level 0 whatever z-index it declares for
 * itself, so from in there this message sat under every piece of chrome — the
 * decorative empty-canvas mark included, which drew its blob straight across
 * the heading. It takes the shell's own foreground level instead, because when
 * the canvas cannot paint at all, the one surface that says so and says how to
 * recover outranks the decoration laid over it.
 */
export function RendererFatalOverlay({ onBack }: { onBack(): void }) {
  const status = useRendererStatus();
  if (status.kind !== 'fatal') return null;

  return (
    <EditorFailureScreen
      placement='overlay'
      title='Canvas renderer unavailable'
      message={
        // Development builds name the failure, so a broken renderer can be told apart at a glance.
        import.meta.env.DEV
          ? `The graphics engine could not start (${status.reason}). Your work is safe — reload the page to try again.`
          : 'The graphics engine could not start. Your work is safe — reload the page to try again.'
      }
      onBack={onBack}
    />
  );
}
