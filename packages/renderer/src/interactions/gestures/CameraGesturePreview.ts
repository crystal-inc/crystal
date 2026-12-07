/** An exact camera after a trusted event accepted by the editor's navigation handler. */
export interface CameraGestureReceipt {
  readonly kind: 'drag' | 'wheel';
  readonly timeMs: number;
  readonly dragButton: number | null;
  readonly point: readonly [number, number];
  readonly bounds: readonly [number, number, number, number];
  readonly camera: readonly [number, number, number, number, number, number];
}

/** Optional native presentation. The editor continues to own the actual gesture. */
export interface CameraGesturePreview {
  acknowledge(receipt: CameraGestureReceipt): void;
  cancel(): void;
}
