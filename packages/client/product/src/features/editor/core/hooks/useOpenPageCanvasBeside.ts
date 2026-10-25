import { useOptionalWorkspaceDocumentBinding } from '../workspace/WorkspaceDocContext';
import type { ReactNode } from 'react';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import {
  useOpenWorkspaceCanvasBeside,
  type WorkspaceCanvasRequest,
} from './useOpenWorkspaceCanvasBeside';

/** A Page action describes the resource; the content adapter acquires its own canonical lease. */
export function useOpenPageCanvasBeside(
  render: (request: WorkspaceCanvasRequest) => ReactNode,
) {
  const main = useOptionalCanvasSession();
  const binding = useOptionalWorkspaceDocumentBinding();
  const open = useOpenWorkspaceCanvasBeside(render);
  return (pageId: string) => {
    if (!main?.binding.isCurrent()) return;
    const page = main.document.getPage(pageId);
    if (page) open(binding?.ref ?? main.document.id, page.id, page.name);
  };
}
