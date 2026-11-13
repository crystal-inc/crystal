import type { EditorViewDescriptor } from './editorSpace';
import type { EditorPaneContent } from '../workspace/EditorSpaceContext';

export const NEW_TAB_TITLE = 'New tab';

/** A new tab owns its identity before the user chooses its resource. */
export function createToolsContent(
  paneId = 'side',
  savedDescriptor?: EditorViewDescriptor,
): EditorPaneContent {
  const viewId = savedDescriptor?.viewId ?? crypto.randomUUID();
  const controller = new AbortController();
  return {
    title: NEW_TAB_TITLE,
    render: null,
    adapter: {
      descriptor: savedDescriptor ?? {
        viewId,
        paneId,
        resource: { kind: 'tools', key: viewId },
      },
      signal: controller.signal,
      commands: {},
      release() {},
    },
    close: () => controller.abort(),
  };
}
