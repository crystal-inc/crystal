import { getClientHost } from '@/platform';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { BrowserHtmlDocument } from '@/platform/BrowserHost';
import {
  createBrowserContent,
  createBrowserPreviewContent,
  type BrowserContentRequest,
} from '@/features/editor/core/browser/browserContent';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { BrowserView } from './BrowserView';

export function useOpenBrowserBeside() {
  const editor = useEditorSpace();
  const workspace = useOptionalWorkspaceDoc();
  return (
    url: string | null = null,
    document?: BrowserHtmlDocument,
  ): boolean => {
    if (!editor) return false;
    const render = (request: BrowserContentRequest) => (
      <BrowserView request={request} />
    );
    const workspaceId = workspace?.id;
    const content = document
      ? createBrowserPreviewContent(
          getClientHost().browser,
          render,
          document,
          workspaceId,
        )
      : createBrowserContent(getClientHost().browser, render, url, {
          workspaceId,
        });
    if (!content) return false;
    editor.open(content);
    return true;
  };
}
