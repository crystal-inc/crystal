import { getClientHost } from '@/platform';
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
  return (
    url: string | null = null,
    document?: BrowserHtmlDocument,
  ): boolean => {
    if (!editor) return false;
    const render = (request: BrowserContentRequest) => (
      <BrowserView request={request} />
    );
    const content = document
      ? createBrowserPreviewContent(getClientHost().browser, render, document)
      : createBrowserContent(getClientHost().browser, render, url);
    if (!content) return false;
    editor.open(content);
    return true;
  };
}
