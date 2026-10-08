import {
  installCanvasDensityWatcher,
  type RenderCoreHost,
  type SharedResourceBudget,
  type ResourceGeometry,
} from '@repo/renderer';
let nextGeneration = 0;
interface Visibility {
  isVisible(): boolean;
  subscribe(listener: () => void): () => void;
}
/** Renderer-only ownership: never closes a tab, canonical document or camera/history. */
export function wireCanvasResourceBudget(
  host: RenderCoreHost,
  owner: SharedResourceBudget,
  container: HTMLElement,
  viewId: string,
  visibility?: Visibility,
  onReturn?: () => void,
): () => void {
  const port = host.resourceBudget;
  if (!port) return () => {}; // Unsupported host retains its existing independent limits.
  let disposed = false;
  let registration: ReturnType<SharedResourceBudget['register']> | null = null;
  const geometry = (): ResourceGeometry => {
    const rect = container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    return {
      deviceWidth: Math.max(1, Math.round(rect.width * dpr)),
      deviceHeight: Math.max(1, Math.round(rect.height * dpr)),
      visible: visibility?.isVisible() ?? true,
    };
  };
  let wasVisible = visibility?.isVisible() ?? true;
  port.setVisible?.(wasVisible);
  const generation = ++nextGeneration;
  // Native read is an ordered current-context observation, not previous-frame metrics.
  void port
    .read()
    .then((initial) => {
      if (disposed) return;
      registration = owner.register({
        identity: { id: viewId, generation, domain: 'canvas-context' },
        hostInstance: initial.hostInstance,
        referenceBytes: initial.referenceTargetBytes,
        appliedBytes: initial.configuredTargetBytes,
        initialObservation: initial,
        representableMinimumBytes: initial.representableMinimumBytes,
        geometry: geometry(),
        apply: (intent) => port.apply(intent),
        // This explicit capability belongs only to canvas; a future browser adapter
        // registers its own resource domain and retention semantics.
        trim: () => port.discardDerived(),
      });
    })
    .catch((error: unknown) => {
      if (!disposed)
        console.warn(
          '[canvas resources] independent reference fallback',
          error,
        );
    });
  const update = () => {
    const next = geometry();
    port.setVisible?.(next.visible);
    if (next.visible && !wasVisible) onReturn?.();
    wasVisible = next.visible;
    registration?.update(next);
  };
  const watcher = installCanvasDensityWatcher(container, update);
  const releaseVisibility = visibility?.subscribe(update);
  return () => {
    disposed = true;
    watcher.destroy();
    releaseVisibility?.();
    registration?.release();
    registration = null;
  };
}
