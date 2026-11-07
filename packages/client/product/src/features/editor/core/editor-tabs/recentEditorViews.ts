import { storedWorkspaceRefKey } from '@/features/workspace-runtime/storedWorkspaceRef';
import { normalizeBrowserUrl } from '@/platform/BrowserHost';
import {
  canvasPageResource,
  type EditorContentAdapter,
} from '../editor-space/editorSpace';
import type { EditorViewResource } from './editorTabs';

export type RecentCanvas = Extract<EditorViewResource, { kind: 'canvas' }> & {
  readonly title: string;
};

export type RecentEditorView =
  | RecentCanvas
  | { readonly kind: 'web'; readonly url: string; readonly title: string }
  | {
      readonly kind: 'code-project';
      readonly workspaceId: string;
      readonly projectId: string;
      readonly title: string;
    };

export function recentViewKey(view: RecentEditorView): string {
  switch (view.kind) {
    case 'canvas':
      return JSON.stringify([
        'canvas',
        view.reference
          ? storedWorkspaceRefKey(view.reference)
          : view.workspaceId,
        view.pageId,
      ]);
    case 'web':
      return JSON.stringify(['web', view.url]);
    case 'code-project':
      return JSON.stringify(['code-project', view.workspaceId, view.projectId]);
  }
}

export function recentViewOf(
  adapter: EditorContentAdapter,
  fallbackTitle?: string,
): RecentEditorView | undefined {
  const title = adapter.getMetadata?.().title || fallbackTitle || '';
  const canvas = canvasPageResource(adapter.descriptor.resource);
  if (canvas) {
    const { kind, workspaceId, reference, pageId } = canvas;
    return { kind, workspaceId, reference, pageId, title };
  }
  const browser = adapter.browser;
  if (!browser) return;
  if (browser.codeProject && browser.workspaceId)
    return {
      kind: 'code-project',
      workspaceId: browser.workspaceId,
      projectId: browser.codeProject.id,
      title: browser.codeProject.name,
    };
  const { url } = browser.getSnapshot();
  if (url) {
    try {
      return {
        kind: 'web',
        url: normalizeBrowserUrl(url),
        title: title === 'Browser' ? '' : title,
      };
    } catch {
      // The browser can report an internal, non-reopenable address.
    }
  }
}
