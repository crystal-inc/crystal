import {
  documentFingerprint,
  emptyDocument,
  fromSceneGraph,
} from '@repo/crystal-format';
import { sha256 } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import type { ImportedSourcePage } from './importSourceWebProject';

export const SOURCE_NAMESPACE = 'crystal.source-project';

function currentPageHash(doc: WorkspaceDoc, pageId: string): string | null {
  const page = doc.getPage(pageId);
  if (!page) return null;
  const model = fromSceneGraph(page.sceneGraph, page.id, {
    ...emptyDocument(),
    pages: [{ id: page.id, name: page.name }],
  });
  return sha256(documentFingerprint(model));
}

/** Capture the materialized canvas after the writer has normalized the imported properties. */
export function recordImportedCanvas(doc: WorkspaceDoc, pageId: string) {
  const hash = currentPageHash(doc, pageId);
  if (!hash) throw new Error('The imported page is missing.');
  const result = doc.pluginData.writeShared({
    targetId: pageId,
    namespace: SOURCE_NAMESPACE,
    key: 'imported-canvas',
    value: hash,
  });
  if (!result.ok)
    throw new Error('The source refresh baseline could not be saved.');
}

/** Approval applies to exactly the pages the designer saw, including edits made while the dialog was open. */
export async function planSourceRefresh(
  doc: WorkspaceDoc,
  pages: readonly ImportedSourcePage[],
  confirm: (editedPages: readonly string[]) => Promise<boolean>,
  reselectedFolder: boolean,
) {
  const seen = new Map<string, string | null>();
  const edited: string[] = [];
  for (const { pageId } of pages) {
    const hash = currentPageHash(doc, pageId);
    seen.set(pageId, hash);
    if (
      hash &&
      hash !==
        doc.pluginData.readShared(pageId, SOURCE_NAMESPACE, 'imported-canvas')
    )
      edited.push(doc.getPage(pageId)!.name);
  }
  const approved =
    (edited.length === 0 && !reselectedFolder) || (await confirm(edited));
  return {
    approved,
    assertUnchanged() {
      for (const [pageId, hash] of seen) {
        if (hash !== currentPageHash(doc, pageId))
          throw new Error(
            'A screen changed while refreshing. Review its latest edits and refresh again.',
          );
      }
    },
  };
}
