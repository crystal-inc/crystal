import { useOptionalCanvasSession } from '../CanvasSessionContext';
import { createContext, use, type ReactNode } from 'react';
import { useOptionalWorkspaceDoc } from '../WorkspaceDocContext';
import {
  getCurrentPresence,
  getDocumentPresence,
} from '../../engine/presenceProvider';

const ViewIdContext = createContext('main');
export function WorkspaceViewProvider({
  viewId,
  children,
}: {
  viewId: string;
  children: ReactNode;
}) {
  return <ViewIdContext value={viewId}>{children}</ViewIdContext>;
}
export function useWorkspacePresence() {
  const canvas = useOptionalCanvasSession();
  const doc = useOptionalWorkspaceDoc();
  const viewId = use(ViewIdContext);
  return (
    canvas?.presence ??
    (doc ? getDocumentPresence(doc, viewId) : getCurrentPresence())
  );
}
