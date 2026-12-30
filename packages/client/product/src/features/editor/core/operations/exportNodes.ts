import type { CanvasSession } from '../workspace/canvasSession';
import { runExport, type RunExportInput } from './runExport';

/** Export several nodes or settings, a file each, one after another. */
export async function exportNodes(
  exports: readonly RunExportInput[],
  canvas?: CanvasSession,
): Promise<void> {
  for (const input of exports) await runExport(input, canvas);
}
