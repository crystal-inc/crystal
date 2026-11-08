import type { Theme } from '@/shared/types/theme';

export const WORKSPACE_PREVIEW_PRESET = 'workspace-card-v1' as const;
/** The baked JPEG includes the canvas colour, so its theme is part of its version. */
// Rebake cached images with the old preview background colours.
export const WORKSPACE_PREVIEW_RENDERER_VERSION = '8' as const;
export function workspacePreviewRendererVersion(theme: Theme): string {
  return `${WORKSPACE_PREVIEW_RENDERER_VERSION}:${theme}`;
}
export const WORKSPACE_PREVIEW_WIDTH = 960;
export const WORKSPACE_PREVIEW_HEIGHT = 600;
export const WORKSPACE_PREVIEW_FILL_RATIO = 0.88;
/** Upper bound on the fit, so a nearly-empty page is framed, not magnified. */
export const WORKSPACE_PREVIEW_MAX_SCALE = 2;
export const WORKSPACE_PREVIEW_IDLE_MS = 20_000;
export const WORKSPACE_PREVIEW_MIN_INTERVAL_MS = 60_000;
export const WORKSPACE_PREVIEW_LEASE_MS = 45_000;
export const WORKSPACE_PREVIEW_REPAIR_CONCURRENCY = 1;
/**
 * How long the offscreen renderer stays warm after its queue drains.
 *
 * Long enough that scrolling a collection reuses one context, short enough that
 * opening the dashboard once does not hold a WebGL context and a WASM heap for
 * the rest of the session. Browsers cap live WebGL contexts per page.
 */
export const WORKSPACE_PREVIEW_HOST_IDLE_MS = 30_000;
