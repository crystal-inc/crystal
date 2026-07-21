type PreviewActiveListener = (active: boolean) => void;

let listener: PreviewActiveListener | null = null;
let current = false;

export function publishPreviewActive(active: boolean): void {
  current = active;
  listener?.(active);
}

export function subscribePreviewActive(next: PreviewActiveListener): () => void {
  listener = next;
  next(current);
  return () => {
    if (listener === next) listener = null;
  };
}
