import {
  crystalNodeFromBaseNode,
  fromWorkspaceRenderScope,
  print,
  withNode,
} from '@repo/crystal-format';
import { createLocalAgentEditorRequestHandler } from '@/features/agent/local/editor-requests/handleLocalAgentEditorRequest';
import { solidFill } from '@repo/paint';
import { createNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import { observeWorkspaceCanonicalApply } from '@/features/editor/core/workspace/workspaceCanonicalActivity';

/** Four cards with four children each, distributed across three existing boards. */
export function armStagedInsert(
  doc: WorkspaceDoc,
  agent: boolean,
  input: 'wheel' | 'pointerdown',
) {
  const page = doc.getPages()[0];
  if (!page) throw new Error('Staged insert needs an open scene');
  const graph = page.sceneGraph;
  const groups = Array.from({ length: 4 }, (_, group) => {
    const parent = 'modern-board-' + (group % 3);
    if (!graph.getNode(parent))
      throw new Error('Staged insert needs three modern boards');
    const card = createNode('frame', {
      transform: {
        x: 120 + (group === 3 ? 320 : 0),
        y: 560,
        width: 240,
        height: 220,
      },
      fills: { fills: [solidFill({ r: 1, g: 0, b: 1, a: 1 })] },
    });
    const children = Array.from({ length: 4 }, (_, index) => ({
      parent: card.id,
      node: createNode('rect', {
        transform: {
          x: 20 + 100 * (index % 2),
          y: 20 + 85 * Math.floor(index / 2),
          width: 80,
          height: 64,
        },
        fills: { fills: [solidFill({ r: 0, g: 1, b: 1, a: 1 })] },
      }),
    }));
    return [{ parent, node: card }, ...children];
  });
  const nodes = groups.flat();
  const receipt = {
    generation: 1,
    serverSequence: 1,
    stateHash: nodes[0]!.node.id,
  };
  // The local helper prepares this payload in another process. Prepare it before
  // input so the measured editor work starts at the same boundary as a real edit.
  const rootIds = ['modern-board-0'];
  const targetNodes = groups
    .filter((group) => group[0]!.parent === rootIds[0])
    .flat();
  const source = targetNodes.reduce(
    (scene, { node, parent }) =>
      withNode(
        scene,
        crystalNodeFromBaseNode({ ...node, parentId: parent }, page.id),
      ),
    fromWorkspaceRenderScope(doc, { rootIds }),
  );
  const crystal = print(source);
  const handle = createLocalAgentEditorRequestHandler((id) =>
    id === doc.id ? doc : undefined,
  );
  const controller = new AbortController();
  let geometry: Promise<boolean> | undefined;
  const insert = () => {
    observeWorkspaceCanonicalApply(
      doc,
      {
        ...receipt,
        author: agent
          ? { kind: 'agent', runId: 'bench', onBehalfOf: 'bench' }
          : undefined,
      },
      () =>
        doc.ephemeralLive(() =>
          graph.batchUpdate(() => {
            for (const { node, parent } of nodes) graph.addNode(node, parent);
          }),
        ),
    );
    if (agent) {
      geometry = handle(
        { op: 'geometry', documentId: doc.id, rootIds, crystal },
        controller.signal,
      ).then(
        (result) =>
          result.op === 'geometry' &&
          targetNodes.every(({ node }) =>
            result.boxes.some(([id]) => id === node.id),
          ),
        () => false,
      );
    }
  };
  window.addEventListener(input, insert, {
    once: true,
    capture: true,
    passive: true,
  });
  const dispose = () => {
    controller.abort();
    window.removeEventListener(input, insert, true);
    const present = nodes.filter(({ node }) => graph.getNode(node.id));
    if (present.length)
      observeWorkspaceCanonicalApply(
        doc,
        { ...receipt, serverSequence: 2 },
        () =>
          doc.ephemeralLive(() =>
            graph.batchUpdate(() => {
              for (const { node } of present.reverse())
                graph.removeNode(node.id);
            }),
          ),
      );
    return present.length;
  };
  return {
    dispose,
    async finish() {
      const measured = await geometry;
      const inserted = dispose();
      if (agent && !measured)
        throw new Error('The edit geometry omitted inserted nodes');
      return inserted;
    },
  };
}
