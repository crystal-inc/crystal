import { fc, it } from '@fast-check/vitest';
import { expect, vi } from 'vitest';
import { fromWorkspaceRenderScope, parse, print } from '@repo/crystal-format';
import { buildRasterScene } from '@repo/design-render/rasterScene';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import { WorkspaceDoc } from '@repo/workspace';
import {
  createIsolatedGeometrySession,
  measureIsolatedGeometry,
  type LocalGeometryRequest,
} from '@/features/agent/local/editor-requests/measureIsolatedGeometry';
import { crystalPage } from '../_fixtures';

/** Width follows the encoded payload, so a text edit changes the answer. */
const payloadProvider: TextLayoutMetricsProvider = {
  internFont: () => 1,
  measureText: (request) => ({
    revision: request.revision,
    logicalSize: { width: request.document.byteLength, height: 20 },
    firstLine: { blockSize: 20, baselineFromTop: 16 },
  }),
};
const deps = {
  loadFonts: async () => ({
    provider: payloadProvider,
    fonts: { faces: [], missing: [] },
  }),
};

interface Card {
  readonly id: string;
  readonly label: string;
  readonly width: number;
}

/** The document a helper would export: the importer's defaults included. */
async function exported(cards: readonly Card[]): Promise<string> {
  const body =
    '<Frame id="root" layout="column" gap={4}>' +
    cards
      .map(
        (card) =>
          `<Frame id="${card.id}" layout="row"><Rect id="${card.id}-r" w={${card.width}} h={8}/>` +
          `<Text id="${card.id}-t" autoResize="auto-width">${card.label}</Text></Frame>`,
      )
      .join('') +
    '</Frame>';
  const input = { crystal: crystalPage(body), rootIds: ['root'] };
  const built = await buildRasterScene(
    parse(input.crystal, { mode: 'strict' }).doc,
    { rootIds: input.rootIds, maxNodes: 200 },
  );
  if (!built.ok) throw new Error('Invalid fixture scene');
  try {
    return print(fromWorkspaceRenderScope(built.scene.workspace, input));
  } finally {
    await built.scene.dispose();
  }
}

const card = (id: string) =>
  fc.record({
    id: fc.constant(id),
    label: fc.stringMatching(/^[A-Za-z ]{1,12}$/),
    width: fc.integer({ min: 1, max: 60 }),
  });
// Text edits, resizes, insertions, removals and reorders of ordinary nodes.
const states = fc.array(
  fc
    .subarray(['a', 'b', 'c', 'd'], { minLength: 1 })
    .chain((ids) => fc.tuple(...ids.map(card)))
    .chain((cards) => fc.shuffledSubarray(cards, { minLength: cards.length })),
  { minLength: 2, maxLength: 5 },
);

it.prop([states], { numRuns: 12 })(
  'applies ordinary node edits in place and answers exactly like a fresh import',
  async (sequence) => {
    const requests: LocalGeometryRequest[] = await Promise.all(
      sequence.map(async (cards) => ({
        op: 'geometry',
        documentId: 'file',
        rootIds: ['root'],
        crystal: await exported(cards),
      })),
    );
    const fresh = [];
    for (const request of requests)
      fresh.push(await measureIsolatedGeometry(request, deps));
    const create = vi.spyOn(WorkspaceDoc, 'createEphemeral');
    const session = createIsolatedGeometrySession();
    try {
      for (const [index, request] of requests.entries())
        expect(await session.measure(request, deps)).toEqual(fresh[index]);
      expect(create).toHaveBeenCalledOnce();
    } finally {
      await session.dispose();
      create.mockRestore();
    }
  },
  60_000,
);
