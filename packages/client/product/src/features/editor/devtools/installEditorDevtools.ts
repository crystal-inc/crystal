import { installDevTrace } from '@repo/shared';

export const EDITOR_DEVTOOLS_INSTALL_SENTINEL = 'GLAZE_EDITOR_DEVTOOLS_TRACE_INSTALL';

export function installEditorDevtools(): void {
  installDevTrace({ installationId: EDITOR_DEVTOOLS_INSTALL_SENTINEL });
}
