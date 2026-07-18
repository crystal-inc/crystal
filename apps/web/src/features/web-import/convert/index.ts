import type { WebImportLayerTree } from '@repo/api-contracts';
import { generateId } from '@repo/shared';
import {
  convertWebLayers as convertWebLayersCore,
  type ConvertResult,
} from '@repo/web-import';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';

export type { ConvertResult } from '@repo/web-import';

/** Connect the framework-neutral converter to the web app's host services. */
export function convertWebLayers(tree: WebImportLayerTree): Promise<ConvertResult> {
  return convertWebLayersCore(tree, {
    createNodeId: () => generateId(),
    resolveFontFamily: resolveAvailableFontFamily,
  });
}
