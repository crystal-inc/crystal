import { CaptureLimitError } from '../capture-host';
import type { CaptureLimits } from '../capture-limits';

/** Bound RGBA allocation before creating a high-density viewport or transporting its PNG. */
export function assertCapturePixelBudget(
  width: number,
  height: number,
  pixelRatio: number,
  limits: CaptureLimits,
): void {
  if (
    ![width, height, pixelRatio].every(
      (value) => Number.isFinite(value) && value > 0,
    ) ||
    width * height * pixelRatio * pixelRatio * 4 > limits.maxSnapshotBytes
  ) {
    throw new CaptureLimitError(
      'capture viewport exceeds the decoded pixel budget',
    );
  }
}
