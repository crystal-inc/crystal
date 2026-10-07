import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import { WorkspaceDoc } from '@repo/workspace';
import { getAllRegistered, registerFont } from '@repo/renderer';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createWorkspaceClipboardTransfer } from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of documents.splice(0)) await doc.destroy();
});
function registered(family: string) {
  return getAllRegistered().find(
    (font) =>
      font.family === family &&
      font.weight === 400 &&
      !font.italic &&
      font.subsetTag === undefined,
  );
}
async function bound(workspaceId: string) {
  const doc = await WorkspaceDoc.createEphemeral({ workspaceId });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const state = createStateProvider({
    document: doc,
    state: mainCanvasViewState,
    signal: new AbortController().signal,
    isCurrent: () => true,
    getPage: () => page,
    getGraph: () => page.sceneGraph,
  });
  return {
    doc,
    page,
    state,
    port: createWorkspaceClipboardTransfer(() => doc),
  };
}

it('keeps an existing target font tuple and its live face intact when foreign paste fails, even with different resource IDs', async () => {
  const family = 'Clipboard safety face';
  const oldBody = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  const targetBody = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Bold.ttf'),
    ),
  );
  const source = await bound('font-conflict-source');
  const sourceText = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: family,
      },
      content: { textContent: 'Copied source face' },
    },
  );
  await registerFont(family, new Uint8Array(oldBody).buffer, {
    weight: 400,
    italic: false,
  });
  await source.doc.atomic('Source', () => {
    source.doc.addFont({
      id: 'source-face-A',
      family,
      weight: 400,
      italic: false,
      bytes: oldBody,
    });
    source.page.sceneGraph.addNode(sourceText);
  });
  const nodes = deepCloneSubtree(
    source.page.sceneGraph,
    sourceText.id,
    'independent',
  );
  const snapshot = source.port.capture(
    source.state,
    [
      {
        kind: 'subtree',
        rootId: nodes[0]!.id,
        nodes,
        destinationParentId: null,
      },
    ],
    new Map([[nodes[0]!.id, sourceText.id]]),
  );
  await source.doc.destroy();
  expect(() => source.doc.tokenStore).toThrow();
  const target = await bound('font-conflict-target');
  const targetText = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: family,
      },
      content: { textContent: 'Existing target face' },
    },
  );
  await target.doc.atomic('Target', () => {
    target.doc.addFont({
      id: 'target-face-B',
      family,
      weight: 400,
      italic: false,
      bytes: targetBody,
    });
    target.page.sceneGraph.addNode(targetText);
  });
  await registerFont(family, new Uint8Array(targetBody).buffer, {
    weight: 400,
    italic: false,
  });
  const before = registered(family)!;
  const corrupt = createNode('polygon');
  corrupt.components.radialShape!.pointCount = 0;
  let failure: unknown;
  try {
    const prepared = await target.port.preparePaste(target.state, snapshot);
    await target.state.commit('Failed foreign paste', (graph) => {
      prepared.stageResources();
      graph.addNode(corrupt);
    });
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(Error);
  expect(failure).toMatchObject({
    message: expect.stringContaining('Conflicting target font tuple'),
  });
  expect(target.page.sceneGraph.getRootIds()).toEqual([targetText.id]);
  const savedBody = target.doc.getFont('target-face-B')?.bytes;
  expect(
    savedBody !== undefined &&
      savedBody.length === targetBody.length &&
      savedBody.every((byte, index) => byte === targetBody[index]),
  ).toBe(true);
  expect(target.doc.getFont('source-face-A') === null).toBe(true);
  expect(registered(family)?.hash).toBe(before.hash);
  expect(registered(family) === before).toBe(true);
  const active = registered(family);
  expect(
    active !== undefined &&
      new Uint8Array(active.buffer).length === targetBody.length &&
      new Uint8Array(active.buffer).every(
        (byte, index) => byte === targetBody[index],
      ),
  ).toBe(true);
});

it('refuses a prepared foreign font after a real intervening registration before atomic staging', async () => {
  const family = 'Clipboard prepared face';
  const original = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  const replacement = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Bold.ttf'),
    ),
  );
  const source = await bound('prepared-font-source');
  const target = await bound('prepared-font-target');
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: family,
      },
      content: { textContent: 'Prepared font text' },
    },
  );
  await source.doc.atomic('Source', () => {
    source.doc.addFont({
      id: 'prepared-original',
      family,
      weight: 400,
      italic: false,
      bytes: original,
    });
    source.page.sceneGraph.addNode(text);
  });
  await registerFont(family, new Uint8Array(original).buffer);
  const nodes = deepCloneSubtree(
    source.page.sceneGraph,
    text.id,
    'independent',
  );
  const snapshot = source.port.capture(
    source.state,
    [
      {
        kind: 'subtree',
        rootId: nodes[0]!.id,
        nodes,
        destinationParentId: null,
      },
    ],
    new Map([[nodes[0]!.id, text.id]]),
  );
  await source.doc.destroy();
  const prepared = await target.port.preparePaste(target.state, snapshot);
  await registerFont(family, new Uint8Array(replacement).buffer);
  const before = registered(family)!;
  await expect(
    target.state.commit('Stale font paste', (graph) => {
      prepared.stageResources();
      graph.addNode(nodes[0]!);
    }),
  ).rejects.toThrow('changed before paste');
  expect(target.page.sceneGraph.getAllNodes().size).toBe(0);
  expect(target.doc.getFont('prepared-original') === null).toBe(true);
  expect(registered(family) === before).toBe(true);
});

it('restores captured subset coverage and variation axes after a closed source alias is replaced', async () => {
  const family = 'Clipboard captured subset';
  const original = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  const replacement = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Bold.ttf'),
    ),
  );
  const source = await bound('subset-font-source');
  const target = await bound('subset-font-target');
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: family,
      },
      content: { textContent: 'Captured Latin' },
    },
  );
  await source.doc.atomic('Source', () => {
    source.doc.addFont({
      id: 'captured-subset',
      family,
      weight: 400,
      italic: false,
      bytes: original,
    });
    source.page.sceneGraph.addNode(text);
  });
  const originalHash = await registerFont(
    family,
    new Uint8Array(original).buffer,
    {
      subsetTag: 'latin',
      unicodeRange: 'U+0000-00FF',
      axes: { wght: 400 },
      bundled: true,
    },
  );
  const nodes = deepCloneSubtree(
    source.page.sceneGraph,
    text.id,
    'independent',
  );
  const snapshot = source.port.capture(
    source.state,
    [
      {
        kind: 'subtree',
        rootId: nodes[0]!.id,
        nodes,
        destinationParentId: null,
      },
    ],
    new Map([[nodes[0]!.id, text.id]]),
  );
  await source.doc.destroy();
  await registerFont(family, new Uint8Array(replacement).buffer, {
    subsetTag: 'latin',
    unicodeRange: 'U+0400-04FF',
    axes: { wght: 700 },
  });
  const prepared = await target.port.preparePaste(target.state, snapshot);
  await target.state.commit('Captured subset paste', (graph) => {
    prepared.stageResources();
    const item = prepared.items[0]!;
    if (item.kind !== 'subtree') throw new Error('Expected ordinary subtree');
    graph.addNode(item.nodes[0]!);
  });
  const restored = getAllRegistered().find(
    (entry) => entry.family === family && entry.subsetTag === 'latin',
  )!;
  expect(restored.hash).toBe(originalHash);
  expect(restored.unicodeRanges).toEqual([[0, 255]]);
  expect(restored.defaultAxes).toEqual({ wght: 400 });
  expect(restored.bundled).toBe(true);
  const bytes = target.doc.getFont('captured-subset')!.bytes;
  expect(
    bytes.length === original.length &&
      bytes.every((byte, index) => byte === original[index]),
  ).toBe(true);
  expect(target.page.sceneGraph.getAllNodes().size).toBe(1);
});

it('transfers a canonical Latin face and a different disjoint Cyrillic subset after source close', async () => {
  const family = 'Clipboard ordinary multiscript';
  const latin = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  const cyrillic = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Bold.ttf'),
    ),
  );
  const source = await bound('multiscript-source');
  const target = await bound('multiscript-target');
  try {
    const a = await registerFont(family, new Uint8Array(latin).buffer, {
      unicodeRange: 'U+0000-00FF',
    });
    const b = await registerFont(family, new Uint8Array(cyrillic).buffer, {
      subsetTag: 'cyrillic',
      unicodeRange: 'U+0400-04FF',
    });
    const text = createNode(
      'text',
      {},
      {
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontFamily: family,
        },
        content: { textContent: 'Latin A and Cyrillic Ж' },
      },
    );
    await source.doc.atomic('Source', () =>
      source.page.sceneGraph.addNode(text),
    );
    expect(source.doc.getFonts().length).toBe(0);
    const nodes = deepCloneSubtree(
      source.page.sceneGraph,
      text.id,
      'independent',
    );
    const captured = source.port.capture(
      source.state,
      [
        {
          kind: 'subtree',
          rootId: nodes[0]!.id,
          nodes,
          destinationParentId: null,
        },
      ],
      new Map([[nodes[0]!.id, text.id]]),
    );
    await source.doc.destroy();
    expect(() => source.doc.tokenStore).toThrow();
    const prepared = await target.port.preparePaste(target.state, captured);
    await target.state.commit('Paste scripts', (graph) => {
      prepared.stageResources();
      const item = prepared.items[0]!;
      if (item.kind !== 'subtree') throw new Error('Expected ordinary text');
      graph.addNode(item.nodes[0]!);
    });
    const fonts = target.doc.getFonts();
    expect(fonts.length).toBe(2);
    expect(
      fonts.some(
        (font) =>
          font.bytes.length === latin.length &&
          font.bytes.every((byte, index) => byte === latin[index]),
      ),
    ).toBe(true);
    expect(
      fonts.some(
        (font) =>
          font.bytes.length === cyrillic.length &&
          font.bytes.every((byte, index) => byte === cyrillic[index]),
      ),
    ).toBe(true);
    expect(
      getAllRegistered().some(
        (font) =>
          font.family === family &&
          font.subsetTag === undefined &&
          font.hash === a,
      ),
    ).toBe(true);
    expect(
      getAllRegistered().some(
        (font) =>
          font.family === family &&
          font.subsetTag === 'cyrillic' &&
          font.hash === b,
      ),
    ).toBe(true);
    expect(target.page.sceneGraph.getAllNodes().size).toBe(1);
  } finally {
    await source.doc.destroy();
    await target.doc.destroy();
  }
});

it.each([
  ['disjoint', 'U+0400-04FF', false],
  ['overlapping', 'U+0000-00FF', true],
] as const)(
  'allows only proven %s coverage beside a different target-owned canonical body',
  async (label, range, refuses) => {
    const family = `Clipboard target coverage ${label}`;
    const original = new Uint8Array(
      await readFile(
        resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
      ),
    );
    const existing = new Uint8Array(
      await readFile(
        resolve(process.cwd(), 'src/assets/fonts/InterVariable-Bold.ttf'),
      ),
    );
    const source = await bound(`target-coverage-source-${label}`);
    const target = await bound(`target-coverage-target-${label}`);
    await registerFont(family, new Uint8Array(original).buffer, {
      subsetTag: 'copied-script',
      unicodeRange: range,
    });
    const text = createNode(
      'text',
      {},
      {
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontFamily: family,
        },
        content: { textContent: refuses ? 'A' : 'Ж' },
      },
    );
    await source.doc.atomic('Source', () =>
      source.page.sceneGraph.addNode(text),
    );
    const nodes = deepCloneSubtree(
      source.page.sceneGraph,
      text.id,
      'independent',
    );
    const captured = source.port.capture(
      source.state,
      [
        {
          kind: 'subtree',
          rootId: nodes[0]!.id,
          nodes,
          destinationParentId: null,
        },
      ],
      new Map([[nodes[0]!.id, text.id]]),
    );
    await source.doc.destroy();
    await target.doc.atomic('Target', () =>
      target.doc.addFont({
        id: 'owned-latin',
        family,
        weight: 400,
        italic: false,
        bytes: existing,
      }),
    );
    await registerFont(family, new Uint8Array(existing).buffer, {
      unicodeRange: 'U+0000-00FF',
    });
    const before = registered(family)!;
    if (refuses) {
      await expect(
        target.port.preparePaste(target.state, captured),
      ).rejects.toThrow('Conflicting target font tuple');
      expect(target.doc.getFonts().length).toBe(1);
      expect(target.page.sceneGraph.getAllNodes().size).toBe(0);
    } else {
      const prepared = await target.port.preparePaste(target.state, captured);
      await target.state.commit('Paste disjoint script', (graph) => {
        prepared.stageResources();
        const item = prepared.items[0]!;
        if (item.kind !== 'subtree') throw new Error('Expected ordinary text');
        graph.addNode(item.nodes[0]!);
      });
      expect(target.doc.getFonts().length).toBe(2);
      expect(target.page.sceneGraph.getAllNodes().size).toBe(1);
    }
    expect(registered(family) === before).toBe(true);
    const bytes = target.doc.getFont('owned-latin')!.bytes;
    expect(
      bytes.length === existing.length &&
        bytes.every((value, index) => value === existing[index]),
    ).toBe(true);
  },
);

it('captures a runtime Cyrillic subset beside a stored canonical Latin face after source close', async () => {
  const family = 'Clipboard stored and runtime scripts';
  const latin = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  const cyrillic = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Bold.ttf'),
    ),
  );
  const source = await bound('stored-runtime-source');
  const target = await bound('stored-runtime-target');
  try {
    const a = await registerFont(family, new Uint8Array(latin).buffer, {
      unicodeRange: 'U+0000-00FF',
    });
    const b = await registerFont(family, new Uint8Array(cyrillic).buffer, {
      subsetTag: 'cyrillic',
      unicodeRange: 'U+0400-04FF',
      axes: { wght: 400 },
    });
    const text = createNode(
      'text',
      {},
      {
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontFamily: family,
        },
        content: { textContent: 'Latin A and Cyrillic Ж' },
      },
    );
    await source.doc.atomic('Source', () => {
      source.doc.addFont({
        id: 'stored-canonical-latin',
        family,
        weight: 400,
        italic: false,
        bytes: latin,
      });
      source.page.sceneGraph.addNode(text);
    });
    expect(source.doc.getFonts().map((font) => font.id)).toEqual([
      'stored-canonical-latin',
    ]);
    const nodes = deepCloneSubtree(
      source.page.sceneGraph,
      text.id,
      'independent',
    );
    const captured = source.port.capture(
      source.state,
      [
        {
          kind: 'subtree',
          rootId: nodes[0]!.id,
          nodes,
          destinationParentId: null,
        },
      ],
      new Map([[nodes[0]!.id, text.id]]),
    );
    await source.doc.destroy();
    expect(() => source.doc.tokenStore).toThrow();
    await registerFont(family, new Uint8Array(latin).buffer, {
      subsetTag: 'cyrillic',
      unicodeRange: 'U+0400-04FF',
      axes: { wght: 700 },
    });
    const prepared = await target.port.preparePaste(target.state, captured);
    await target.state.commit('Paste scripts', (graph) => {
      prepared.stageResources();
      const item = prepared.items[0]!;
      if (item.kind !== 'subtree') throw new Error('Expected ordinary text');
      graph.addNode(item.nodes[0]!);
    });
    const fonts = target.doc.getFonts();
    expect(fonts.length).toBe(2);
    expect(target.doc.getFont('stored-canonical-latin')?.id).toBe(
      'stored-canonical-latin',
    );
    expect(
      fonts.some(
        (font) =>
          font.bytes.length === latin.length &&
          font.bytes.every((byte, index) => byte === latin[index]),
      ),
    ).toBe(true);
    expect(
      fonts.some(
        (font) =>
          font.bytes.length === cyrillic.length &&
          font.bytes.every((byte, index) => byte === cyrillic[index]),
      ),
    ).toBe(true);
    expect(
      getAllRegistered().some(
        (font) =>
          font.family === family &&
          font.subsetTag === undefined &&
          font.hash === a,
      ),
    ).toBe(true);
    expect(
      getAllRegistered().some(
        (font) =>
          font.family === family &&
          font.subsetTag === 'cyrillic' &&
          font.hash === b,
      ),
    ).toBe(true);
    const restored = getAllRegistered().find(
      (font) => font.family === family && font.subsetTag === 'cyrillic',
    )!;
    expect(restored.unicodeRanges).toEqual([[1024, 1279]]);
    expect(restored.defaultAxes).toEqual({ wght: 400 });
    expect(target.page.sceneGraph.getAllNodes().size).toBe(1);
  } finally {
    await source.doc.destroy();
    await target.doc.destroy();
  }
});

it('reuses the stored body ID for distinct runtime registrations with identical bytes and ignores unrelated families', async () => {
  const family = 'Clipboard shared-body registrations';
  const body = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  const source = await bound('shared-body-source');
  const target = await bound('shared-body-target');
  await registerFont(family, new Uint8Array(body).buffer, {
    unicodeRange: 'U+0000-00FF',
  });
  const hash = await registerFont(family, new Uint8Array(body).buffer, {
    subsetTag: 'cyrillic',
    unicodeRange: 'U+0400-04FF',
    axes: { wght: 450 },
  });
  await registerFont(
    'Clipboard unrelated registration',
    new Uint8Array(body).buffer,
  );
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: family,
      },
      content: { textContent: 'A Ж' },
    },
  );
  await source.doc.atomic('Stored face', () => {
    source.doc.addFont({
      id: 'shared-stored-face',
      family,
      weight: 400,
      italic: false,
      bytes: body,
    });
    source.page.sceneGraph.addNode(text);
  });
  const nodes = deepCloneSubtree(
    source.page.sceneGraph,
    text.id,
    'independent',
  );
  const captured = source.port.capture(
    source.state,
    [
      {
        kind: 'subtree',
        rootId: nodes[0]!.id,
        nodes,
        destinationParentId: null,
      },
    ],
    new Map([[nodes[0]!.id, text.id]]),
  );
  await source.doc.destroy();
  expect(() => source.doc.tokenStore).toThrow();
  const prepared = await target.port.preparePaste(target.state, captured);
  await target.state.commit('Shared body paste', (graph) => {
    prepared.stageResources();
    const item = prepared.items[0]!;
    if (item.kind !== 'subtree') throw new Error('Expected text');
    graph.addNode(item.nodes[0]!);
  });
  const resources = target.doc.getFonts();
  expect(resources.map((font) => font.id)).toEqual(['shared-stored-face']);
  expect(
    resources[0]!.bytes.length === body.length &&
      resources[0]!.bytes.every((byte, index) => byte === body[index]),
  ).toBe(true);
  const registrations = getAllRegistered().filter(
    (font) => font.family === family,
  );
  expect(registrations.length).toBe(2);
  expect(registrations.every((font) => font.hash === hash)).toBe(true);
  expect(
    registrations.find((font) => font.subsetTag === 'cyrillic')?.defaultAxes,
  ).toEqual({ wght: 450 });
});
