import { useSyncExternalStore } from 'react';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { getWorkspaceEditAuthority } from '../workspace/workspaceEditAuthority';

/** Search the documents already held by the editor; never acquire a new document. */
export function useOpenEditorPages() {
  const main = useWorkspaceDoc();
  const editor = useEditorSpace();
  const documents = () => {
    const docs = new Map([[main.id, main]]);
    for (const pane of editor?.panes ?? [])
      for (const content of pane.tabs) {
        if (content.adapter.signal.aborted) continue;
        const session = content.adapter.canvasSession?.();
        if (
          session &&
          !session.signal.aborted &&
          getWorkspaceEditAuthority(session.document)?.getSnapshot().status !==
            'revoked'
        )
          docs.set(session.document.id, session.document);
      }
    return [...docs.values()].filter((doc) => !doc.ydoc.isDestroyed);
  };
  const snapshot = useSyncExternalStore(
    (changed) => {
      const release = documents().flatMap((doc) => {
        const authority = getWorkspaceEditAuthority(doc);
        return [
          doc.subscribePages(changed),
          ...(authority ? [authority.subscribe(changed)] : []),
        ];
      });
      for (const pane of editor?.panes ?? [])
        for (const content of pane.tabs) {
          const stop = content.adapter.subscribeViewState?.(changed);
          if (stop) release.push(stop);
        }
      return () => {
        for (const stop of release) stop();
      };
    },
    () =>
      JSON.stringify(
        documents().flatMap((doc) =>
          doc.getUserPages().map((page) => ({
            workspaceId: doc.id,
            pageId: page.id,
            name: page.name,
          })),
        ),
      ),
  );
  // A primitive snapshot keeps useSyncExternalStore stable without a second document cache.
  return JSON.parse(snapshot) as readonly {
    workspaceId: string;
    pageId: string;
    name: string;
  }[];
}
