import { useRendererStatus } from '@/features/editor/core/hooks/useRendererStatus';

/**
 * Visible, typed fatal state for the canvas. render-core is the sole renderer —
 * if it can't load / init, loses an unrecoverable WebGL context, or (native)
 * latches its host dead, there is no fallback backend. Instead of a silent black
 * canvas this overlay tells the user the canvas is unavailable. The document is
 * untouched (render-core is read-only over the scene), so this is a rendering
 * outage — reloading re-attempts the backend.
 */
export function RendererFatalOverlay() {
  const status = useRendererStatus();
  if (status.kind !== 'fatal') return null;

  return (
    <div
      role="alert"
      className="absolute inset-0 z-50 flex items-center justify-center bg-[var(--background)]/80 backdrop-blur-sm"
    >
      <div className="max-w-sm rounded-xl border border-[var(--panel-separator)] bg-[var(--color-surface-tertiary)] px-6 py-5 text-center shadow-lg">
        <p className="text-section-label font-semibold text-[var(--foreground)]">
          Canvas renderer unavailable
        </p>
        <p className="mt-2 text-label text-[var(--foreground-secondary)]">
          The graphics engine could not start. Your work is safe — reload the page to try again.
        </p>
        <p className="mt-3 text-caption text-[var(--foreground-muted)]">{status.reason}</p>
      </div>
    </div>
  );
}
