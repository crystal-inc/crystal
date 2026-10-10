import { getClientHost } from '@/platform';
import { createBrowserContent } from '@/features/editor/core/browser/browserContent';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { BrowserView } from './BrowserView';

export function useOpenBrowserBeside() {
  const editor = useEditorSpace();
  return (url: string | null = null) => {
    const content = createBrowserContent(
      getClientHost().browser,
      (request) => <BrowserView request={request} />,
      url,
    );
    if (content) editor?.open(content);
  };
}
