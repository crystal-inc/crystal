import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceCollaboration } from './workspaceCollaboration';
import { decodeRemotePreview } from './previewCodec';
import {
  captureTextRelativeRange,
  resolveTextRelativeRange,
} from '@repo/engine/nodes';
import * as Y from 'yjs';

// Weak owner is the exact acquired document, not a workspace ID shared across accounts/endpoints.
const documents = new WeakMap<WorkspaceDoc, WorkspaceCollaboration>();
export function getWorkspaceCollaboration(
  doc: WorkspaceDoc,
): WorkspaceCollaboration {
  let owner = documents.get(doc);
  if (!owner) {
    owner = new WorkspaceCollaboration(
      doc.id,
      (gesture, pageId) =>
        decodeRemotePreview(gesture, pageId, (page, id) =>
          doc.getPage(page)?.sceneGraph.getNode(id),
        ),
      {
        capture(pageId, selection) {
          const fragment = doc
            .getPage(pageId)
            ?.sceneGraph.getNode(selection.nodeId)?.components.text?.doc;
          if (!fragment?.doc) return undefined;
          const range = captureTextRelativeRange(fragment, selection);
          return {
            nodeId: selection.nodeId,
            anchor: Y.relativePositionToJSON(range.from),
            head: Y.relativePositionToJSON(range.to),
          };
        },
        resolve(pageId, selection) {
          const fragment = doc
            .getPage(pageId)
            ?.sceneGraph.getNode(selection.nodeId)?.components.text?.doc;
          if (!fragment?.doc) return undefined;
          const range = resolveTextRelativeRange(fragment, {
            from: Y.createRelativePositionFromJSON(selection.anchor),
            to: Y.createRelativePositionFromJSON(selection.head),
          });
          return range ? { nodeId: selection.nodeId, ...range } : undefined;
        },
      },
    );
    documents.set(doc, owner);
  }
  return owner;
}
export function releaseWorkspaceCollaboration(doc: WorkspaceDoc): void {
  documents.get(doc)?.dispose();
  documents.delete(doc);
}

/** Cancel authored drafts without creating an owner or discarding queued receipts. */
export function cancelWorkspaceLocalEdits(doc: WorkspaceDoc): void {
  documents.get(doc)?.cancelLocalEdits();
}
