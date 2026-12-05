import { codeSyncDesignKey, type CodeSyncDesign } from '@repo/api-contracts';
import {
  codeSyncNodeFingerprint,
  codeSyncTokenFingerprint,
  crystalNodeFromBaseNode,
} from '@repo/crystal-format';
import { parseTokenId } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';

export type CodeSyncDesignObservation = {
  design: CodeSyncDesign;
  designFingerprint: string | null;
};

function designPageId(
  document: WorkspaceDoc,
  design: Extract<CodeSyncDesign, { kind: 'node' }>,
) {
  return document.compactDocument?.pageOf(design.nodeId) ?? design.pageId;
}

function readDesign(
  document: WorkspaceDoc,
  design: CodeSyncDesign,
  visitNode: (nodeId: string, pageId: string) => void,
): CodeSyncDesignObservation {
  if (design.kind === 'token') {
    const token = document.tokenStore.getToken(parseTokenId(design.tokenId));
    return {
      design,
      designFingerprint: token ? codeSyncTokenFingerprint(token) : null,
    };
  }

  const storedPage = document.getPage(designPageId(document, design));
  const page = storedPage?.sceneGraph.getNode(design.nodeId)
    ? storedPage
    : document
        .getPages()
        .find(
          (candidate) =>
            candidate.isSceneGraphLoaded &&
            candidate.sceneGraph.getNode(design.nodeId),
        );
  const graph = page?.sceneGraph;
  const root = graph?.getNode(design.nodeId);
  if (!page || !graph || !root) return { design, designFingerprint: null };

  visitNode(root.id, page.id);
  const designFingerprint = codeSyncNodeFingerprint(
    crystalNodeFromBaseNode(root, page.id),
    (parent) =>
      graph.getChildren(parent.id).map((child) => {
        visitNode(child.id, page.id);
        return crystalNodeFromBaseNode(child, page.id);
      }),
  );
  return { design: { ...design, pageId: page.id }, designFingerprint };
}

export function readCodeSyncDesign(
  document: WorkspaceDoc,
  design: CodeSyncDesign,
): CodeSyncDesignObservation {
  return readDesign(document, design, () => {});
}

type TrackedDesign = {
  design: CodeSyncDesign;
  members: Set<string>;
  last?: CodeSyncDesignObservation;
};

/** Observe the bound design objects using scene transactions, outside the render loop. */
export function observeCodeSyncDesigns(
  document: WorkspaceDoc,
  designs: readonly CodeSyncDesign[],
  publish: (changes: readonly CodeSyncDesignObservation[]) => void,
): () => void {
  const tracked = new Map(
    designs.map((design): [string, TrackedDesign] => [
      codeSyncDesignKey(design),
      { design, members: new Set() },
    ]),
  );
  const rootsByMember = new Map<string, Set<string>>();
  const pageSubscriptions = new Map<
    string,
    { page: ReturnType<WorkspaceDoc['getPages']>[number]; stop: () => void }
  >();
  const pending = new Set(tracked.keys());
  const missing = new Set<string>();
  const memberKey = (pageId: string, nodeId: string) =>
    JSON.stringify([pageId, nodeId]);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    timer = undefined;
    const changes: CodeSyncDesignObservation[] = [];
    for (const key of pending) {
      const item = tracked.get(key)!;
      if (item.design.kind === 'node') {
        const page = document.getPage(designPageId(document, item.design));
        // Loading and scheduling are owned by the workspace. A deferred page is not a missing node.
        if (page && !page.isSceneGraphLoaded) continue;
      }
      for (const member of item.members) {
        const roots = rootsByMember.get(member)!;
        roots.delete(key);
        if (roots.size === 0) rootsByMember.delete(member);
      }
      item.members.clear();
      const next = readDesign(document, item.design, (nodeId, pageId) => {
        const member = memberKey(pageId, nodeId);
        item.members.add(member);
        const roots = rootsByMember.get(member) ?? new Set();
        roots.add(key);
        rootsByMember.set(member, roots);
      });
      if (
        item.design.kind === 'node' &&
        next.designFingerprint === null &&
        document.getPages().some((page) => !page.isSceneGraphLoaded)
      ) {
        // The node might be on a deferred page. Reconsider when that page loads.
        missing.add(key);
        continue;
      }
      if (
        !item.last ||
        next.designFingerprint !== item.last.designFingerprint ||
        (next.design.kind === 'node' &&
          item.last.design.kind === 'node' &&
          next.design.pageId !== item.last.design.pageId)
      ) {
        changes.push(next);
        item.last = next;
      }
      if (item.design.kind === 'node') {
        if (next.designFingerprint === null) missing.add(key);
        else missing.delete(key);
      }
      item.design = next.design;
    }
    pending.clear();
    if (changes.length > 0) publish(changes);
  }

  function schedule() {
    if (pending.size === 0) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(flush, 100);
  }

  function bindPages() {
    const pages = document.getPages();
    for (const [pageId, { page, stop }] of pageSubscriptions) {
      if (document.getPage(pageId) === page) continue;
      stop();
      pageSubscriptions.delete(pageId);
      for (const [key, { design }] of tracked)
        if (design.kind === 'node' && design.pageId === pageId)
          pending.add(key);
    }
    for (const page of pages) {
      if (pageSubscriptions.has(page.id)) continue;
      let stopGraph: (() => void) | undefined;
      const stopLoaded = page.onSceneGraphLoaded(() => {
        const graph = page.sceneGraph;
        for (const key of missing) pending.add(key);
        for (const [key, { design }] of tracked)
          if (
            design.kind === 'node' &&
            designPageId(document, design) === page.id
          )
            pending.add(key);
        stopGraph = graph.subscribeAll((dirty) => {
          for (const id of dirty) {
            for (const root of rootsByMember.get(memberKey(page.id, id)) ?? [])
              pending.add(root);
            if (tracked.has(`node:${id}`)) pending.add(`node:${id}`);
            for (const parent of graph.getAncestors(id)) {
              const ancestor = `node:${parent.id}`;
              if (tracked.has(ancestor)) pending.add(ancestor);
            }
          }
          schedule();
        });
        schedule();
      });
      pageSubscriptions.set(page.id, {
        page,
        stop: () => {
          stopLoaded();
          stopGraph?.();
        },
      });
    }
    schedule();
  }

  bindPages();
  const stopPages = document.subscribePages(bindPages);
  const stopTokens = document.tokenStore.subscribe(({ tokenChanges }) => {
    for (const { tokenId } of tokenChanges) {
      const key = `token:${tokenId}`;
      if (tracked.has(key)) pending.add(key);
    }
    schedule();
  });
  return () => {
    clearTimeout(timer);
    stopPages();
    stopTokens();
    for (const { stop } of pageSubscriptions.values()) stop();
  };
}
