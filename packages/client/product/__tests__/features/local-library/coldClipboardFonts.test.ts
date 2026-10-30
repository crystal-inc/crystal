import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { WorkspaceDoc, type WorkspaceFontResource } from '@repo/workspace';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import { getAllRegistered } from '@repo/renderer';
import {
  createWorkspaceClipboardTransfer,
  createForeignClipboardSnapshot,
} from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import '../../_setup/clientHost';

const latin = new Uint8Array(
  readFileSync(
    new URL('../../../src/assets/fonts/InterVariable.ttf', import.meta.url),
  ),
);
const arabic = new Uint8Array(
  readFileSync(
    new URL(
      '../../../src/assets/fonts/NotoSansArabic-Regular.ttf',
      import.meta.url,
    ),
  ),
);
function faces(family: string): WorkspaceFontResource[] {
  return [
    {
      id: 'cold-latin',
      family,
      weight: 400,
      italic: false,
      bytes: latin,
      subsetTag: 'latin',
      unicodeRanges: [[0, 127]],
      axes: { wght: 450, opsz: 20 },
      bundled: false,
      isFallback: false,
    },
    {
      id: 'cold-arabic',
      family,
      weight: 400,
      italic: false,
      bytes: arabic,
      subsetTag: 'arabic',
      unicodeRanges: [[0x600, 0x6ff]],
      bundled: false,
      isFallback: false,
    },
  ];
}
const stateFor = (doc: WorkspaceDoc) =>
  createStateProvider({
    document: doc,
    state: mainCanvasViewState,
    signal: new AbortController().signal,
    isCurrent: () => true,
    getPage: () => doc.getPages()[0]!,
    getGraph: () => doc.getPages()[0]!.sceneGraph,
  });
function textNode(family: string) {
  return createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: family,
        fontWeight: 400,
      },
      content: { textContent: 'Local مرحبا' },
    },
  );
}
function capture(source: WorkspaceDoc, family: string) {
  const node = textNode(family),
    graph = source.getPages()[0]!.sceneGraph;
  graph.addNode(node);
  const nodes = deepCloneSubtree(graph, node.id, 'independent');
  return createWorkspaceClipboardTransfer(() => source).capture(
    stateFor(source),
    [
      {
        kind: 'subtree',
        destinationParentId: null,
        rootId: nodes[0]!.id,
        nodes,
      },
    ],
    new Map([[nodes[0]!.id, node.id]]),
  );
}

it('pastes every cold saved font subset with its exact metadata without a source registration', async () => {
  const family = `Cold clipboard ${crypto.randomUUID()}`,
    resources = faces(family);
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: crypto.randomUUID(),
    imageStore: null,
  });
  const target = await WorkspaceDoc.createEphemeral({
    workspaceId: crypto.randomUUID(),
    imageStore: null,
  });
  try {
    for (const font of resources) source.addFont(font);
    expect(getAllRegistered().filter((font) => font.family === family)).toEqual(
      [],
    );
    const copied = capture(source, family);
    await source.destroy();
    const prepared = await createWorkspaceClipboardTransfer(
      () => target,
    ).preparePaste(stateFor(target), copied);
    await target.atomic('Paste', () => {
      prepared.stageResources();
      for (const item of prepared.items)
        if (item.kind === 'subtree')
          for (const node of item.nodes)
            target.getPages()[0]!.sceneGraph.addNode(node);
    });
    expect(target.getFonts()).toEqual(resources);
    const restored = getAllRegistered().filter(
      (font) => font.family === family,
    );
    expect(restored).toHaveLength(2);
    expect(restored.find((font) => font.subsetTag === 'latin')).toMatchObject({
      unicodeRanges: [[0, 127]],
      defaultAxes: { wght: 450, opsz: 20 },
      bundled: false,
    });
    expect(restored.find((font) => font.subsetTag === 'arabic')).toMatchObject({
      unicodeRanges: [[0x600, 0x6ff]],
      bundled: false,
    });
    expect(restored.every((font) => !font.isFallback)).toBe(true);
  } finally {
    await source.destroy();
    await target.destroy();
  }
});

it('refuses a foreign font identity with the same body but conflicting saved variation metadata', async () => {
  const family = `Conflicting clipboard ${crypto.randomUUID()}`;
  const font = faces(family)[0]!;
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: crypto.randomUUID(),
    imageStore: null,
  });
  const target = await WorkspaceDoc.createEphemeral({
    workspaceId: crypto.randomUUID(),
    imageStore: null,
  });
  try {
    source.addFont({ ...font, axes: { wght: 600, opsz: 20 } });
    target.addFont(font);
    const copied = capture(source, family);
    await expect(
      createWorkspaceClipboardTransfer(() => target).preparePaste(
        stateFor(target),
        copied,
      ),
    ).rejects.toThrow(/font/i);
    expect(target.getFont(font.id)).toEqual(font);
    expect(
      getAllRegistered().filter((registered) => registered.family === family),
    ).toEqual([]);
  } finally {
    await source.destroy();
    await target.destroy();
  }
});

it('retains font metadata on a foreign browser capture that never had a source document', async () => {
  const family = `Foreign clipboard ${crypto.randomUUID()}`;
  const font = faces(family)[0]!;
  const target = await WorkspaceDoc.createEphemeral({
    workspaceId: crypto.randomUUID(),
    imageStore: null,
  });
  try {
    const node = textNode(family);
    const copied = createForeignClipboardSnapshot(
      [
        {
          kind: 'subtree',
          destinationParentId: null,
          rootId: node.id,
          nodes: [node],
        },
      ],
      { images: [], fonts: [font] },
    );
    const prepared = await createWorkspaceClipboardTransfer(
      () => target,
    ).preparePaste(stateFor(target), copied);
    await target.atomic('Paste', () => {
      prepared.stageResources();
    });
    expect(target.getFont(font.id)).toEqual(font);
    expect(
      getAllRegistered().find((registered) => registered.family === family),
    ).toMatchObject({
      subsetTag: 'latin',
      unicodeRanges: [[0, 127]],
      defaultAxes: { wght: 450, opsz: 20 },
    });
  } finally {
    await target.destroy();
  }
});
