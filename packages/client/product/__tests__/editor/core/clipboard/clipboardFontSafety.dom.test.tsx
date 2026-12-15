import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createNode,
  createInstanceNode,
  fontTupleKey,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import {
  componentLayerId,
  deepCloneForest,
  deepCloneSubtree,
} from '@repo/engine/scene';
import { parseTokenId } from '@repo/engine/tokens';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { WorkspaceDoc } from '@repo/workspace';
import {
  getAllRegistered,
  registerFont,
  onFontRegistered,
  calculateActiveFontCap,
  setCurrentDocFontCount,
} from '@repo/renderer';
import type { TextLayoutMetricsProvider } from '@repo/renderer/geometry-projection';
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

it('validates a copied face before restoring it and retries past target conflicts and live consumers', async () => {
  const source = await bound('measured-clipboard-source');
  const copied = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  const other = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Bold.ttf'),
    ),
  );

  async function captureFace(family: string) {
    await registerFont(family, copied.slice().buffer);
    const text = createNode(
      'text',
      {},
      {
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontFamily: family,
        },
        content: { textContent: 'Copy with its face' },
      },
    );
    text.components.text!.autoResize = 'auto-height';
    await source.doc.atomic('Copy source', () =>
      source.page.sceneGraph.addNode(text),
    );
    const nodes = deepCloneSubtree(
      source.page.sceneGraph,
      text.id,
      'independent',
    );
    return source.port.capture(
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
  }

  const conflictFamily = 'Measured clipboard target conflict';
  const liveFamily = 'Measured clipboard live consumer';
  const conflictSnapshot = await captureFace(conflictFamily);
  const liveSnapshot = await captureFace(liveFamily);
  await source.doc.destroy();

  for (const [family, snapshot, reason] of [
    [conflictFamily, conflictSnapshot, 'target conflict'],
    [liveFamily, liveSnapshot, 'live consumer'],
  ] as const) {
    const target = await bound(`${family} target`);
    await registerFont(family, other.slice().buffer);
    const before = registered(family);
    const metrics: TextLayoutMetricsProvider = {
      internFont: () => 1,
      measureText: ({ revision, boxWidth }) => ({
        revision,
        logicalSize: { width: boxWidth, height: 25 },
        firstLine: { blockSize: 25, baselineFromTop: 18 },
      }),
    };
    const port = createWorkspaceClipboardTransfer(
      () => target.doc,
      () => metrics,
    );
    if (reason === 'target conflict')
      await target.doc.atomic('Conflicting font', () =>
        target.doc.addFont({
          id: 'owned',
          family,
          bytes: other,
          weight: 400,
          italic: false,
        }),
      );
    const release = onFontRegistered(
      () => {},
      (face) => reason === 'live consumer' && face === before,
    );
    try {
      await expect(port.preparePaste(target.state, snapshot)).rejects.toThrow(
        reason === 'target conflict'
          ? 'Conflicting target font tuple'
          : 'is in use',
      );
      expect(registered(family) === before).toBe(true);
    } finally {
      release();
    }
    const destination =
      reason === 'target conflict' ? await bound('Compatible target') : target;
    // The same renderer may be rebound to another file. Its in-flight result
    // must honor both documents independently.
    const stillConflicting =
      reason === 'target conflict'
        ? expect(port.preparePaste(target.state, snapshot)).rejects.toThrow(
            'Conflicting target font tuple',
          )
        : Promise.resolve();
    const destinationPort = createWorkspaceClipboardTransfer(
      () => destination.doc,
      () => metrics,
    );
    const [result] = await Promise.all([
      destinationPort.preparePaste(destination.state, snapshot),
      stillConflicting,
    ]);
    await destination.state.commit('Retry', () => result.stageResources());
    expect(destination.doc.getFonts().map((font) => font.family)).toEqual([
      family,
    ]);
    expect(registered(family)?.hash).not.toEqual(before?.hash);
  }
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

it('allows disjoint coverage and refuses overlapping coverage beside a different target-owned body', async () => {
  const source = await bound('target-coverage-source');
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

  async function captureSubset(family: string, range: string, content: string) {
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
        content: { textContent: content },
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
    return source.port.capture(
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
  }

  const disjointFamily = 'Clipboard target coverage disjoint';
  const overlappingFamily = 'Clipboard target coverage overlapping';
  const disjoint = await captureSubset(disjointFamily, 'U+0400-04FF', 'Ж');
  const overlapping = await captureSubset(
    overlappingFamily,
    'U+0000-00FF',
    'A',
  );
  await source.doc.destroy();

  for (const [family, captured, refuses] of [
    [disjointFamily, disjoint, false],
    [overlappingFamily, overlapping, true],
  ] as const) {
    const target = await bound(`${family} target`);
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
  }
});

it('captures a runtime Cyrillic subset beside a stored canonical Latin face after source close', async () => {
  const family = 'Clipboard stored and runtime scripts';
  const latin = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  // A second body with a wght axis: the registry drops wght from a binary
  // without one, and InterVariable-Bold.ttf varies only in optical size.
  const cyrillic = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Italic.ttf'),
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

it('restores a captured runtime-only face after real public LRU eviction on authored paste', async () => {
  const family = 'Authored evicted clipboard face';
  const body = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  const replacement = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Bold.ttf'),
    ),
  );
  const source = await bound('authored-evicted-font');
  const hash = await registerFont(family, new Uint8Array(body).buffer, {
    subsetTag: 'latin',
    unicodeRange: 'U+0020-00FF',
    axes: { wght: 425 },
  });
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: family,
      },
      content: { textContent: 'Missing runtime body' },
    },
  );
  await source.doc.atomic('Source', () => source.page.sceneGraph.addNode(text));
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
  expect(source.doc.getFonts().length).toBe(0);
  setCurrentDocFontCount(0);
  for (let i = 0; i <= calculateActiveFontCap() * 2; i++)
    await registerFont(
      `Authored eviction pressure ${i}`,
      new Uint8Array(replacement).buffer,
    );
  expect(getAllRegistered().some((font) => font.family === family)).toBe(false);
  const prepared = await source.port.preparePaste(source.state, captured);
  await source.state.commit('Authored restored face', (graph) => {
    prepared.stageResources();
    const item = prepared.items[0]!;
    if (item.kind !== 'subtree') throw new Error('Expected text');
    graph.addNode(item.nodes[0]!);
  });
  const restored = getAllRegistered().find(
    (font) => font.family === family && font.subsetTag === 'latin',
  )!;
  expect(restored.hash).toBe(hash);
  expect(restored.unicodeRanges).toEqual([[32, 255]]);
  expect(restored.defaultAxes).toEqual({ wght: 425 });
  const restoredBody = new Uint8Array(restored.buffer);
  expect(
    restoredBody.length === body.length &&
      restoredBody.every((byte, index) => byte === body[index]),
  ).toBe(true);
  expect(source.doc.getFonts().length).toBe(0);
  expect(source.page.sceneGraph.getRootIds().length).toBe(2);
  source.doc.undo.undo();
  expect(source.page.sceneGraph.getRootIds()).toEqual([text.id]);
  expect(getAllRegistered().some((font) => font === restored)).toBe(true);
});

it('keeps a completed runtime replacement between authored preparation and atomic staging', async () => {
  const family = 'Authored intervening clipboard face';
  const body = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  // A second body with a wght axis: the registry drops wght from a binary
  // without one, and InterVariable-Bold.ttf varies only in optical size.
  const replacement = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Italic.ttf'),
    ),
  );
  const source = await bound('authored-intervening-font');
  await registerFont(family, new Uint8Array(body).buffer, {
    subsetTag: 'latin',
    unicodeRange: 'U+0000-00FF',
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
      content: { textContent: 'Current font at stage' },
    },
  );
  await source.doc.atomic('Source', () => source.page.sceneGraph.addNode(text));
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
  const prepared = await source.port.preparePaste(source.state, captured);
  const hash = await registerFont(family, new Uint8Array(replacement).buffer, {
    subsetTag: 'latin',
    unicodeRange: 'U+0020-00FF',
    axes: { wght: 650 },
  });
  const current = getAllRegistered().find(
    (font) => font.family === family && font.subsetTag === 'latin',
  )!;
  await source.state.commit('Authored current face', (graph) => {
    prepared.stageResources();
    const item = prepared.items[0]!;
    if (item.kind !== 'subtree') throw new Error('Expected text');
    graph.addNode(item.nodes[0]!);
  });
  expect(
    getAllRegistered().some((font) => font === current && font.hash === hash),
  ).toBe(true);
  expect(current.unicodeRanges).toEqual([[32, 255]]);
  expect(current.defaultAxes).toEqual({ wght: 650 });
  expect(source.doc.getFonts().length).toBe(0);
  expect(source.page.sceneGraph.getRootIds().length).toBe(2);
});

it('keeps a current runtime subset independent of its shared stored canonical body ID on authored paste', async () => {
  const family = 'Authored shared provenance face';
  const a = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  // A second body with a wght axis: the registry drops wght from a binary
  // without one, and InterVariable-Bold.ttf varies only in optical size.
  const b = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Italic.ttf'),
    ),
  );
  const source = await bound('authored-shared-provenance');
  const canonicalHash = await registerFont(family, new Uint8Array(a).buffer, {
    unicodeRange: 'U+0000-00FF',
    axes: { wght: 400 },
  });
  await registerFont(family, new Uint8Array(a).buffer, {
    subsetTag: 'cyrillic',
    unicodeRange: 'U+0400-04FF',
    axes: { wght: 450 },
  });
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: family,
      },
      content: { textContent: 'A Ж shared original' },
    },
  );
  await source.doc.atomic('Stored canonical', () => {
    source.doc.addFont({
      id: 'shared-canonical-A',
      family,
      weight: 400,
      italic: false,
      bytes: a,
    });
    source.page.sceneGraph.addNode(text);
  });
  const originalText = textFragmentToPmJson(
    source.page.sceneGraph.getNode(text.id)!.components.text!.doc,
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
  const hash = await registerFont(family, new Uint8Array(b).buffer, {
    subsetTag: 'cyrillic',
    unicodeRange: 'U+0400-04FF',
    axes: { wght: 650 },
  });
  const current = getAllRegistered().find(
    (font) => font.family === family && font.subsetTag === 'cyrillic',
  )!;
  const canonical = getAllRegistered().find(
    (font) => font.family === family && font.subsetTag === undefined,
  )!;
  const prepared = await source.port.preparePaste(source.state, captured);
  await source.state.commit('Authored shared body', (graph) => {
    prepared.stageResources();
    const item = prepared.items[0]!;
    if (item.kind !== 'subtree') throw new Error('Expected text');
    graph.addNode(item.nodes[0]!);
  });
  const saved = source.doc.getFont('shared-canonical-A')!.bytes;
  expect(
    saved.length === a.length &&
      saved.every((byte, index) => byte === a[index]),
  ).toBe(true);
  expect(source.doc.getFonts().map((font) => font.id)).toEqual([
    'shared-canonical-A',
  ]);
  expect(
    getAllRegistered().some(
      (font) => font === canonical && font.hash === canonicalHash,
    ),
  ).toBe(true);
  const active = getAllRegistered().find(
    (font) => font.family === family && font.subsetTag === 'cyrillic',
  )!;
  expect(active.hash).toBe(hash);
  expect(active === current).toBe(true);
  expect(active.unicodeRanges).toEqual([[1024, 1279]]);
  expect(active.defaultAxes).toEqual({ wght: 650 });
  const body = new Uint8Array(active.buffer);
  expect(
    body.length === b.length && body.every((byte, index) => byte === b[index]),
  ).toBe(true);
  expect(
    textFragmentToPmJson(
      source.page.sceneGraph.getNode(text.id)!.components.text!.doc,
    ),
  ).toEqual(originalText);
  expect(source.page.sceneGraph.getRootIds().length).toBe(2);
  source.doc.undo.undo();
  expect(source.page.sceneGraph.getRootIds()).toEqual([text.id]);
  expect(getAllRegistered().some((font) => font === current)).toBe(true);
});

it('reads only the preview and occurrence font bodies with or without the master', async () => {
  const source = await bound('computed-font-source');
  const family = 'Clipboard computed family';
  const other = 'Clipboard unrelated registered face';
  const bytes = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  await registerFont(other, new Uint8Array(bytes).buffer);
  const inactiveBytes = vi.spyOn(registered(other)!.buffer, 'slice');
  try {
    const variant = createNode('frame');
    const set = wrapVariantInComponentSet(variant);
    const layer = componentLayerId('label');
    const label = createNode(
      'text',
      {
        componentLayer: { id: layer },
        valueSources: {
          sources: { 'text:fontFamily': { source: '{family}' } },
        },
      },
      {
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontWeight: 400,
        },
        content: { textContent: 'Selected face' },
      },
    );
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: variant.components.transform,
    });
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: [layer],
          property: { kind: 'text-field', field: 'fontWeight' },
          value: { kind: 'value', value: 700 },
        },
      ],
    };
    const id = parseTokenId('font-family');
    await source.doc.atomic('Fonts', () => {
      source.doc.tokenStore.addSet(
        {
          id: 's',
          name: 'Fonts',
          tokens: {
            [id]: {
              id,
              name: 'Family',
              path: 'family',
              type: 'fontFamily',
              value: { type: 'fontFamily', source: other },
            },
          },
        },
        { status: 'enabled' },
      );
      for (const weight of [400, 700])
        source.doc.addFont({
          id: 'computed-' + weight,
          family,
          weight,
          italic: false,
          bytes,
        });
      for (let i = 0; i < 12; i++)
        source.doc.addFont({
          id: 'unused-' + i,
          family: 'Unused ' + i,
          weight: 400,
          italic: false,
          bytes,
        });
      const graph = source.page.sceneGraph;
      graph.addNode(set);
      graph.addNode(variant, set.id);
      graph.addNode(label, variant.id);
      graph.addNode(instance);
    });
    const preview = source.doc.tokenStore
      .getPreviewStore()
      .forOwner(Symbol('font-preview'));
    const token = source.doc.tokenStore.getSet('s')!.tokens.get(id)!;
    preview.set({ ...token, value: { type: 'fontFamily', source: family } });
    const graph = source.page.sceneGraph;
    function capture(withMaster: boolean) {
      const ids = withMaster ? [set.id, instance.id] : [instance.id];
      const originals = new Map<string, string>();
      const items = deepCloneForest(graph, ids, 'independent').map(
        (nodes, index) => {
          const root = ids[index]!;
          const sourceNodes = [
            graph.getNode(root)!,
            ...graph.getDescendants(root),
          ];
          nodes.forEach((node, at) =>
            originals.set(node.id, sourceNodes[at]!.id),
          );
          return {
            kind: 'subtree' as const,
            rootId: nodes[0]!.id,
            nodes,
            destinationParentId: null,
          };
        },
      );
      const reads = vi.spyOn(source.doc, 'getFont');
      try {
        const snapshot = source.port.capture(source.state, items, originals);
        expect(reads.mock.calls.map(([id]) => id).sort()).toEqual(
          withMaster ? ['computed-400', 'computed-700'] : ['computed-700'],
        );
        expect(inactiveBytes).not.toHaveBeenCalled();
        return snapshot;
      } finally {
        reads.mockRestore();
      }
    }

    const occurrence = capture(false);
    const masterAndOccurrence = capture(true);
    preview.clear();
    await source.doc.destroy();

    for (const [snapshot, withMaster] of [
      [occurrence, false],
      [masterAndOccurrence, true],
    ] as const) {
      const target = await bound(`computed-font-target-${withMaster}`);
      const paste = await target.port.preparePaste(target.state, snapshot);
      await target.state.commit('Paste', () => paste.stageResources());
      expect(target.doc.hasFontResource('computed-700')).toBe(true);
      expect(target.doc.hasFontResource('computed-400')).toBe(withMaster);
    }
  } finally {
    inactiveBytes.mockRestore();
  }
});

it('ignores dormant saved fallback bytes with or without a registered target body', async () => {
  const source = await bound('dormant-fallback-source');
  const family = 'Clipboard dormant fallback';
  const fallback = { family, weight: 400, italic: false, isFallback: true };
  const active = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Copied text face',
      },
      content: { textContent: 'Ordinary text' },
    },
  );
  await source.doc.atomic('Source', () => {
    source.doc.addFont({
      ...fallback,
      id: 'dormant',
      bytes: Uint8Array.of(1, 2, 3),
    });
    source.page.sceneGraph.addNode(text);
  });

  for (const live of [false, true]) {
    const target = await bound(`dormant-fallback-target-${live}`);
    await target.doc.atomic('Target', () => {
      target.doc.addFont({ ...fallback, id: 'target-face', bytes: active });
    });
    if (live) await registerFont(family, active.slice().buffer, fallback);
    else expect(registered(family)).toBeUndefined();
    try {
      const nodes = deepCloneSubtree(
        source.page.sceneGraph,
        text.id,
        'independent',
      );
      const rootId = nodes[0]!.id;
      const reads = vi.spyOn(source.doc, 'getFont');
      const snapshot = source.port.capture(
        source.state,
        [{ kind: 'subtree', nodes, rootId, destinationParentId: null }],
        new Map([[rootId, text.id]]),
      );
      expect(reads).not.toHaveBeenCalledWith('dormant');
      reads.mockRestore();
      const paste = await target.port.preparePaste(target.state, snapshot);
      await target.state.commit('Paste', () => paste.stageResources());
      expect(target.doc.hasFontResource('dormant')).toBe(false);
      if (live) {
        const id =
          'clipboard-font:' +
          registered(family)!.hash +
          ':' +
          fontTupleKey(family, 400, false);
        expect(target.doc.hasFontResource(id)).toBe(true);
      } else {
        expect(
          target.doc
            .getFonts()
            .filter((font) => font.family === family)
            .map((font) => font.id),
        ).toEqual(['target-face']);
      }
    } finally {
      if (live) await registerFont(family, active.slice().buffer);
    }
  }
});

it('keeps an unresolved font binding on an authored paste', async () => {
  const source = await bound('unresolved-font-source');
  const target = await bound('unresolved-font-target');
  const text = createNode(
    'text',
    {
      valueSources: {
        sources: { 'text:fontFamily': { source: '{missing.family}' } },
      },
    },
    { content: { textContent: 'Editable locally' } },
  );
  const graph = source.page.sceneGraph;
  await source.doc.atomic('Text', () => graph.addNode(text));
  const nodes = deepCloneSubtree(graph, text.id, 'independent');
  const rootId = nodes[0]!.id;
  const items = [
    { kind: 'subtree' as const, nodes, rootId, destinationParentId: null },
  ];
  const snapshot = source.port.capture(
    source.state,
    items,
    new Map([[rootId, text.id]]),
  );
  expect(
    (await source.port.preparePaste(source.state, snapshot)).items,
  ).toEqual(items);
  await expect(
    target.port.preparePaste(target.state, snapshot),
  ).rejects.toThrow();
});
