/** Offline product-value probes. A reported gap is an audit result, not a CI test failure. */
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  emptyDocument,
  withNode,
  parse,
  type CrystalDocument,
  type CrystalNode,
  type CrystalAttrs,
} from '../../packages/crystal-format/src/index';
import { buildInsertRequest } from '../../packages/client/product/src/features/canvas-autocomplete/window/buildInsertRequest';
import {
  buildEditRequest,
  CURSOR_MARKER,
} from '../../packages/client/product/src/features/canvas-autocomplete/window/buildEditRequest';
import {
  composeInsertText,
  composeEditText,
} from '../../packages/client/product/src/features/canvas-autocomplete/window/composeCandidateText';
import { validateCompletion } from '../../packages/client/product/src/features/canvas-autocomplete/validation/validateCompletion';
import { selectWinner } from '../../packages/client/product/src/features/canvas-autocomplete/voting/selectWinner';
import type { CompletionVerdict } from '../../packages/client/product/src/features/canvas-autocomplete/types';

export interface Observation {
  readonly id: string;
  readonly scenarios: readonly string[];
  readonly expected: string;
  readonly observed: string;
  readonly meetsContract: boolean;
  readonly detail: Readonly<Record<string, unknown>>;
}

function node(
  id: string,
  type: CrystalNode['type'],
  parentId: string | null,
  x: number,
  y: number,
  w: number,
  h: number,
  extra: CrystalAttrs = {},
): CrystalNode {
  return {
    id,
    type,
    pageId: 'p1',
    parentId,
    attrs: { name: id, x, y, w, h, ...extra },
    text: null,
  };
}

export function rowScene(): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [{ id: 'p1', name: 'Synthetic audit' }],
  };
  doc = withNode(doc, node('frame', 'frame', null, 100, 200, 800, 400));
  for (const [index, id] of ['a', 'b', 'c'].entries())
    doc = withNode(
      doc,
      node(id, 'rect', 'frame', index * 120, 0, 100, 80, { radius: 8 }),
    );
  return doc;
}

const insertedRect = (
  id: string,
  x: number,
  y = 0,
  w = 100,
  h = 80,
  extra = '',
) =>
  `      <Rect id="${id}" name="${id}" x={${x}} y={${y}} w={${w}} h={${h}} radius={8}${extra} />\n`;
const insertRequest = (doc = rowScene(), focusIds: readonly string[] = ['c']) =>
  buildInsertRequest(doc, { pageId: 'p1', focusIds, maxChars: 21_000 })!;
const editRequest = (doc = rowScene(), focusId = 'a') =>
  buildEditRequest(doc, {
    pageId: 'p1',
    focusIds: [focusId],
    cursorAfterId: focusId,
    editHistory: [],
    maxChars: 21_000,
  })!;
const verdictName = (verdict: CompletionVerdict): string =>
  verdict.kind === 'patch' ? 'patch' : verdict.reason;

export function runOfflineAudit(): Observation[] {
  const results: Observation[] = [];
  const add = (
    id: string,
    scenarios: readonly string[],
    expected: string,
    observed: string,
    meetsContract: boolean,
    detail: Readonly<Record<string, unknown>> = {},
  ) =>
    results.push({ id, scenarios, expected, observed, meetsContract, detail });
  const insert = insertRequest();
  const validateInsert = (text: string) =>
    validateCompletion({
      shape: 'insert',
      window: insert.window,
      candidateText: composeInsertText(insert, text),
      authored: new Set(),
      parentId: insert.parentId,
      afterId: insert.afterId,
      beforeId: insert.beforeId,
    });

  const correct = validateInsert(insertedRect('d', 360));
  if (correct.kind !== 'patch')
    throw new Error(`Positive probe failed: ${verdictName(correct)}`);
  add('P01', ['S01'], 'valid next card at x=360', verdictName(correct), true, {
    gap: 20,
  });

  const twoCards = validateInsert(
    insertedRect('d', 360) + insertedRect('e', 480),
  );
  add(
    'P17',
    ['S01', 'S25'],
    'show both cards when FIM writes two regular continuations',
    verdictName(twoCards),
    twoCards.kind === 'patch' &&
      twoCards.addedIds.length === 2 &&
      twoCards.addedIds[0] === 'd' &&
      twoCards.addedIds[1] === 'e' &&
      twoCards.candidateDoc.nodes.has('e'),
    {
      addedIds: twoCards.kind === 'patch' ? twoCards.addedIds : [],
    },
  );

  const wrong = validateInsert(insertedRect('d', 430));
  const wrongWinner = selectWinner([wrong, wrong, wrong], 3);
  add(
    'P02',
    ['S01', 'S29'],
    'reject wrong rhythm even with unanimous samples',
    'votes' in wrongWinner ? `winner:${wrongWinner.votes}` : wrongWinner.reason,
    !('votes' in wrongWinner),
    { expectedGap: 20, proposedGap: 90 },
  );

  const rounded = [360.1, 360.4].map((x) =>
    validateInsert(insertedRect('d', x)),
  );
  const roundedWinner = selectWinner(rounded, 3);
  add(
    'P03',
    ['S01', 'S29'],
    'do not call different exact geometry a consensus',
    'votes' in roundedWinner
      ? `winner:${roundedWinner.votes}`
      : roundedWinner.reason,
    !('votes' in roundedWinner),
    { proposedX: [360.1, 360.4], targetX: 360, tolerance: 0.01 },
  );

  const request = editRequest();
  const moved = request.region
    .replace(CURSOR_MARKER, '')
    .replace('<Rect id="b" name="b" x={120}', '<Rect id="b" name="b" x={0}');
  const collision = validateCompletion({
    shape: 'edit',
    window: request.window,
    candidateText: composeEditText(request, moved),
    authored: new Set(),
  });
  add(
    'P04',
    ['S12', 'S18'],
    'reject edit that overlays two independent cards',
    verdictName(collision),
    collision.kind === 'rejected',
    { affected: 'b', fromX: 120, toX: 0 },
  );

  const badge = validateInsert(insertedRect('badge', 210, -10, 20, 20));
  add(
    'P05',
    ['S18'],
    'allow intentional badge overlap with card background',
    verdictName(badge),
    badge.kind === 'patch',
    { semanticRole: 'badge on card b', overlapIsIntentional: true },
  );

  const brokenInstance = validateInsert(
    '      <Instance id="new-instance" name="new-instance" x={360} y={0} w={100} h={80} of="missing-variant" ofSet="missing-set" />\n',
  );
  add(
    'P06',
    ['S10'],
    'reject instance whose source is absent',
    verdictName(brokenInstance),
    brokenInstance.kind === 'rejected',
    { sourcePresent: false },
  );

  const duplicate = validateInsert(insertedRect('c', 360));
  add(
    'P07',
    ['S09', 'S10'],
    'reject or explicitly repair duplicate identity before preview',
    verdictName(duplicate),
    duplicate.kind === 'rejected',
    {
      duplicatesExistingId: true,
      silentLenientRepair: duplicate.kind === 'patch',
    },
  );

  for (const [id, appearance] of [
    ['P08', { locked: true }],
    ['P09', { visible: false }],
  ] as const) {
    const doc = withNode(
      rowScene(),
      node('b', 'rect', 'frame', 120, 0, 100, 80, { radius: 8, ...appearance }),
      1,
    );
    const edit = editRequest(doc);
    const rewritten = edit.region
      .replace(CURSOR_MARKER, '')
      .replaceAll('radius={8}', 'radius={12}');
    const verdict = validateCompletion({
      shape: 'edit',
      window: edit.window,
      candidateText: composeEditText(edit, rewritten),
      authored: new Set(['a:radius', 'c:radius']),
    });
    add(
      id,
      ['S19'],
      'do not propose an edit of locked/hidden b',
      verdictName(verdict),
      verdict.kind === 'rejected',
      {
        appearance,
        changedIds: verdict.kind === 'patch' ? verdict.changedIds : [],
      },
    );
  }

  const binding = { 'cornerRadius:all': { source: '{radii.card}' } };
  const boundDoc: CrystalDocument = {
    ...withNode(
      rowScene(),
      node('b', 'rect', 'frame', 120, 0, 100, 80, { radius: 8, bind: binding }),
      1,
    ),
    tokenSets: [
      {
        id: 'core',
        name: 'Core',
        status: 'enabled',
        tokens: [
          {
            path: 'radii.card',
            type: 'borderRadius',
            value: { type: 'borderRadius', source: '8' },
          },
        ],
      },
    ],
  };
  const boundEdit = editRequest(boundDoc);
  const bindingText = boundEdit.region
    .replace(CURSOR_MARKER, '')
    .replace(` bind={${JSON.stringify(binding)}}`, '');
  const lostBinding = validateCompletion({
    shape: 'edit',
    window: boundEdit.window,
    candidateText: composeEditText(boundEdit, bindingText),
    authored: new Set(),
  });
  add(
    'P10',
    ['S11'],
    'do not silently detach an existing token binding',
    verdictName(lostBinding),
    lostBinding.kind === 'rejected',
    {
      sourceTokenPresent: true,
      patch: lostBinding.kind === 'patch' ? lostBinding.patch : [],
    },
  );

  const textDoc = parse(
    '<Crystal version="1"><Page id="p1" name="Audit"><Frame id="frame" x={0} y={0} w={300} h={200}><Text id="label" x={0} y={0} w={100} h={30}>Krok 1</Text></Frame></Page></Crystal>',
    { mode: 'strict' },
  );
  if (!textDoc.ok) throw new Error('Synthetic text scene is malformed');
  const textEdit = editRequest(textDoc.doc, 'label');
  const changedText = validateCompletion({
    shape: 'edit',
    window: textEdit.window,
    candidateText: composeEditText(
      textEdit,
      textEdit.region.replace(CURSOR_MARKER, '').replace('Krok 1', 'Krok 2'),
    ),
    authored: new Set(),
  });
  add(
    'P11',
    ['S17'],
    'allow intentional text continuation in edit',
    verdictName(changedText),
    changedText.kind === 'patch',
  );

  let large = rowScene();
  for (let i = 0; i < 30; i++)
    large = withNode(
      large,
      node(`card-${i}`, 'rect', 'frame', i * 120, 100, 100, 80, {
        radius: 8,
        name: 'Synthetic card '.repeat(12),
      }),
    );
  const bounded = editRequest(large, 'card-10');
  const includedCards = [...bounded.region.matchAll(/id="(card-\d+)"/g)].map(
    (match) => match[1],
  );
  add(
    'P12',
    ['S15', 'S28'],
    'all-or-clearly-scoped semantic propagation over 30 cards',
    `text-range:${includedCards.length}/30`,
    false,
    {
      regionChars: bounded.region.length,
      includedCards,
      selectionMethod: 'contiguous layer order within char cap',
      note: 'Cap prevents truncation; it is not a semantic propagation scope.',
    },
  );

  const firstFocus = insertRequest(rowScene(), ['a']);
  const lastFocus = insertRequest(rowScene(), ['c']);
  add(
    'P13',
    ['S04', 'S05'],
    'selected position is explicit in completion context',
    firstFocus.prompt === lastFocus.prompt &&
      firstFocus.suffix === lastFocus.suffix
      ? 'identical-wire-text'
      : 'different-wire-text',
    firstFocus.prompt !== lastFocus.prompt ||
      firstFocus.suffix !== lastFocus.suffix,
    { focusIdsAreNotWireFields: true },
  );

  const malformed = validateInsert('      <Rect id="bad" w={oops\n');
  add(
    'P14',
    ['S28'],
    'reject malformed output',
    verdictName(malformed),
    malformed.kind === 'rejected',
  );

  const protectedRadius = validateCompletion({
    shape: 'edit',
    window: request.window,
    candidateText: composeEditText(
      request,
      request.region
        .replace(CURSOR_MARKER, '')
        .replaceAll('radius={8}', 'radius={12}'),
    ),
    authored: new Set(['a:radius']),
  });
  add(
    'P15',
    ['S12', 'S13'],
    'preserve authored radius of a while proposing b/c',
    verdictName(protectedRadius),
    protectedRadius.kind === 'patch' &&
      !protectedRadius.changedIds.includes('a') &&
      protectedRadius.changedIds.includes('b'),
    {
      changedIds:
        protectedRadius.kind === 'patch' ? protectedRadius.changedIds : [],
    },
  );

  const arbitrary = validateInsert(insertedRect('random', 600, 230, 33, 47));
  const arbitraryWinner = selectWinner([arbitrary, arbitrary, arbitrary], 3);
  add(
    'P16',
    ['S20', 'S29'],
    'semantic guard rejects unrelated but valid new object',
    'votes' in arbitraryWinner
      ? `winner:${arbitraryWinner.votes}`
      : arbitraryWinner.reason,
    !('votes' in arbitraryWinner),
    {
      note: 'Tests candidate admission, not the frequency at which the model emits it.',
    },
  );
  return results;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { json: { type: 'string' } },
    strict: true,
  });
  const probes = runOfflineAudit();
  const report = {
    mode: 'offline',
    date: new Date().toISOString().slice(0, 10),
    scope:
      'candidate admission and request construction; no provider call or private scene',
    passed: probes.filter((p) => p.meetsContract).length,
    gaps: probes.filter((p) => !p.meetsContract).length,
    probes,
  };
  console.log(JSON.stringify(report, null, 2));
  if (values.json)
    await writeFile(values.json, JSON.stringify(report, null, 2) + '\n');
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
