import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { resolveCanvasPage } from './resolveCanvasPage';
import type { CanvasWorkTargetIdentity } from './canvasWorkTargetOwnership';

/** The current editor document and visible page own delegated canvas work. */
export function currentCanvasWorkTarget(): CanvasWorkTargetIdentity | null {
  const doc = getCurrentDoc();
  if (doc === null) return null;
  try {
    return { doc, page: resolveCanvasPage(doc) };
  } catch {
    return null;
  }
}
