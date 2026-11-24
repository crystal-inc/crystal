import type { LandingOutcome } from '@repo/renderer';
import {
  getCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '../../engine/currentCanvasEngine';

/**
 * Run a large write as one landing: the canvas showing `pageId` keeps what it
 * adds hidden while it prepares it, then shows it at once. Without such a
 * canvas the write simply runs. `settled` resolves once it is on the canvas.
 */
export async function landOnCanvas<T>(
  target: {
    readonly pageId: string;
    readonly label: string;
    /** The canvas to land on; the current one by default. */
    readonly engine?: CanvasEngineResetPort | null;
  },
  write: () => T | Promise<T>,
): Promise<{ result: T; settled: Promise<LandingOutcome> }> {
  const engine =
    target.engine === undefined ? getCurrentCanvasEngine() : target.engine;
  const landing = engine?.landings?.beginLanding({
    pageId: target.pageId,
    label: target.label,
  });
  try {
    const result = await write();
    landing?.end();
    return { result, settled: landing?.settled ?? Promise.resolve('revealed') };
  } catch (error) {
    landing?.cancel();
    throw error;
  }
}
