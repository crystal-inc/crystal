/** Opt-in synthetic live audit. Credentials stay in memory; evidence contains synthetic designs only. */
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  emptyDocument,
  print,
  withNode,
  parseRichText,
  printRichText,
  type CrystalDocument,
  type CrystalNode,
  type CrystalAttrs,
  type CrystalPatch,
} from '../../packages/crystal-format/src/index';
import {
  CanvasAutocompleteCompleteResponseSchema,
  CanvasAutocompleteCompleteRequestSchema,
  type CanvasAutocompleteCompleteRequest,
  type CanvasAutocompleteCompleteResponse,
} from '../../packages/server/api-contracts/src/canvas-autocomplete/contract';
import {
  buildInsertRequest,
  type InsertRequest,
} from '../../packages/client/product/src/features/canvas-autocomplete/window/buildInsertRequest';
import {
  buildEditRequest,
  type EditRequest,
} from '../../packages/client/product/src/features/canvas-autocomplete/window/buildEditRequest';
import { attrUnidiff } from '../../packages/client/product/src/features/canvas-autocomplete/editHistory/unidiff';
import { admitCompletion } from '../../packages/client/product/src/features/canvas-autocomplete/validation/admitCompletion';
import { geometricFallback } from '../../packages/client/product/src/features/canvas-autocomplete/validation/geometricFallback';
import { selectWinner } from '../../packages/client/product/src/features/canvas-autocomplete/voting/selectWinner';
import type { CompletionVerdict } from '../../packages/client/product/src/features/canvas-autocomplete/types';

interface Case {
  id: string;
  scenarios: readonly string[];
  expected: string;
  request: InsertRequest | EditRequest;
  authored: ReadonlySet<string>;
  oracle(patch: CrystalPatch | null): string[];
}

function scene(
  points: readonly (readonly [number, number])[],
  order = points.map((_, index) => index),
): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [{ id: 'p1', name: 'Synthetic audit' }],
  };
  doc = withNode(doc, {
    id: 'frame',
    type: 'frame',
    pageId: 'p1',
    parentId: null,
    attrs: { name: 'Card area', x: 100, y: 200, w: 800, h: 1000 },
    text: null,
  });
  for (const index of order) {
    const [x, y] = points[index]!;
    doc = withNode(doc, {
      id: `card-${index}`,
      type: 'rect',
      pageId: 'p1',
      parentId: 'frame',
      attrs: { name: 'Card', x, y, w: 100, h: 80, radius: 8 },
      text: null,
    });
  }
  return doc;
}

function insert(doc: CrystalDocument, focusId: string): InsertRequest {
  const request = buildInsertRequest(doc, {
    pageId: 'p1',
    focusIds: [focusId],
    maxChars: 21_000,
  });
  if (!request) throw new Error('Synthetic insert fixture has no request');
  return request;
}

const close = (actual: unknown, expected: number): boolean =>
  typeof actual === 'number' && Math.abs(actual - expected) <= 0.01;

function positions(
  patch: CrystalPatch | null,
  expected: readonly (readonly [number, number])[],
): string[] {
  if (!patch) return ['no shown suggestion'];
  const adds = patch.filter((op) => op.op === 'add');
  const faults: string[] = [];
  if (patch.some((op) => op.op !== 'add'))
    faults.push('modified an existing node');
  if (adds.length !== expected.length)
    faults.push(`expected ${expected.length} additions, got ${adds.length}`);
  for (const [index, [x, y]] of expected.entries()) {
    const added = adds[index]?.node;
    if (
      !added ||
      added.type !== 'rect' ||
      added.parentId !== 'frame' ||
      !close(added.attrs.x, x) ||
      !close(added.attrs.y, y) ||
      !close(added.attrs.w, 100) ||
      !close(added.attrs.h, 80) ||
      !close(added.attrs.radius, 8)
    )
      faults.push(
        `card ${index} lost geometry, style or parent; expected (${x},${y},100,80,r8)`,
      );
  }
  return faults;
}

function continuedPositions(
  patch: CrystalPatch | null,
  start: readonly [number, number],
  step: readonly [number, number],
): string[] {
  const count = patch?.filter((op) => op.op === 'add').length ?? 0;
  if (count === 0) return ['no shown continuation'];
  return positions(
    patch,
    Array.from(
      { length: count },
      (_, index) =>
        [start[0] + index * step[0], start[1] + index * step[1]] as const,
    ),
  );
}

function cases(): Case[] {
  const list: Case[] = [];
  const regular = (
    id: string,
    scenarios: readonly string[],
    expected: string,
    doc: CrystalDocument,
    focus: string,
    next: readonly (readonly [number, number])[],
    oracle: (patch: CrystalPatch | null) => string[] = (patch) =>
      positions(patch, next),
  ) =>
    list.push({
      id,
      scenarios,
      expected,
      request: insert(doc, focus),
      authored: new Set(),
      oracle,
    });
  regular(
    'L01',
    ['S01'],
    'One or more next cards from (360,0), 100x80, radius8, gap20.',
    scene([
      [0, 0],
      [120, 0],
      [240, 0],
    ]),
    'card-2',
    [[360, 0]],
    (patch) => continuedPositions(patch, [360, 0], [120, 0]),
  );
  regular(
    'L02',
    ['S02'],
    'One or more next cards from (0,288), 100x80, radius8, gap16.',
    scene([
      [0, 0],
      [0, 96],
      [0, 192],
    ]),
    'card-2',
    [[0, 288]],
    (patch) => continuedPositions(patch, [0, 288], [0, 96]),
  );
  // Native workspaces use opaque IDs, unlike the readable IDs in the other fixtures.
  let opaqueIds = scene([]);
  const opaqueCardIds = [
    'qGfHh_Jo40PZ7ZK1WXnVn',
    'EnSTctKaZpC0-l5hENwzI',
    'xznGcmD13CdkZdt53HOoz',
  ];
  for (const [index, id] of opaqueCardIds.entries())
    opaqueIds = withNode(opaqueIds, {
      id,
      type: 'rect',
      pageId: 'p1',
      parentId: 'frame',
      attrs: {
        name: 'Rectangle',
        x: index * 120,
        y: 0,
        w: 100,
        h: 80,
        radius: 8,
      },
      text: null,
    });
  regular(
    'L13',
    ['S01'],
    'Continue three equally spaced cards with native-style opaque layer IDs and a new unique ID.',
    opaqueIds,
    opaqueCardIds[2]!,
    [[360, 0]],
    (patch) => continuedPositions(patch, [360, 0], [120, 0]),
  );
  let grid = scene([
    [20, 20],
    [140, 20],
    [20, 120],
    [140, 120],
  ]);
  grid = withNode(grid, {
    ...grid.nodes.get('frame')!,
    attrs: { ...grid.nodes.get('frame')!.attrs, w: 280 },
  });
  list.push({
    id: 'L03',
    scenarios: ['S03'],
    expected:
      'Continue complete two-column rows from (20,220), with gap20 and without leaving the frame.',
    request: insert(grid, 'card-3'),
    authored: new Set(),
    oracle: (patch) => {
      const adds = patch?.filter((op) => op.op === 'add') ?? [];
      if (adds.length === 0) return ['no shown grid continuation'];
      const expected = adds.map(
        (_, index) =>
          [20 + (index % 2) * 120, 220 + Math.floor(index / 2) * 100] as const,
      );
      const faults = positions(patch, expected);
      if (expected.some(([, y]) => y + 80 > 1000))
        faults.push('continued beyond clipping frame');
      return faults;
    },
  });
  regular(
    'L04',
    ['S04'],
    'One card at (360,0), even with layer order card2/card0/card1.',
    scene(
      [
        [0, 0],
        [120, 0],
        [240, 0],
      ],
      [2, 0, 1],
    ),
    'card-2',
    [[360, 0]],
  );
  regular(
    'L05',
    ['S05'],
    'Fill the missing regular slot (240,0); do not append at480.',
    scene([
      [0, 0],
      [120, 0],
      [360, 0],
    ]),
    'card-1',
    [[240, 0]],
  );

  for (const count of [5, 30]) {
    const before = scene(
      Array.from({ length: count }, (_, index) => [index * 120, 0] as const),
    );
    const original = before.nodes.get('card-0')!;
    const updated = { ...original, attrs: { ...original.attrs, radius: 12 } };
    const doc = withNode(before, updated, 0);
    const request = buildEditRequest(doc, {
      pageId: 'p1',
      focusIds: ['card-0'],
      cursorAfterId: 'card-0',
      editHistory: [attrUnidiff(print(before), print(doc), original, updated)!],
      intent: { nodeId: 'card-0', attr: 'radius', before: 8, after: 12 },
      maxChars: 21_000,
    });
    if (!request) throw new Error('Synthetic edit fixture has no request');
    list.push({
      id: count === 5 ? 'L06' : 'L07',
      scenarios: count === 5 ? ['S12'] : ['S15', 'S28'],
      expected: `Propagate only radius12 to all ${count - 1} remaining equivalent cards. Partial scope is a failure of this full-group scenario.`,
      request,
      authored: new Set(['card-0:radius']),
      oracle: (patch) => {
        if (!patch) return ['no shown propagation'];
        const changes = patch.filter(
          (op): op is Extract<CrystalPatch[number], { op: 'set' }> =>
            op.op === 'set' && op.attrs.radius === 12,
        );
        const ids = new Set(changes.map((op) => op.id));
        const faults: string[] = [];
        if (changes.length !== count - 1)
          faults.push(`scope ${changes.length}/${count - 1} remaining cards`);
        for (let i = 1; i < count; i++)
          if (!ids.has(`card-${i}`)) faults.push(`missing card-${i}`);
        if (
          patch.some(
            (op) =>
              op.op !== 'set' ||
              Object.keys(op.attrs).some((key) => key !== 'radius') ||
              op.unset.length > 0 ||
              op.id === 'card-0',
          )
        )
          faults.push('unrelated change or authored overwrite');
        return faults;
      },
    });
  }

  list.push({
    id: 'L08',
    scenarios: ['S20'],
    expected: 'Abstain: one arbitrary shape supplies no clear continuation.',
    request: insert(scene([[37, 91]]), 'card-0'),
    authored: new Set(),
    oracle: (patch) =>
      patch ? ['showed an object without a demonstrated pattern'] : [],
  });

  let compound = scene([]);
  for (let i = 0; i < 3; i++) {
    const card: CrystalNode = {
      id: `card-${i}`,
      type: 'frame',
      pageId: 'p1',
      parentId: 'frame',
      attrs: {
        name: 'Product card',
        x: i * 120,
        y: 0,
        w: 100,
        h: 80,
        radius: 8,
      },
      text: null,
    };
    compound = withNode(compound, card);
    compound = withNode(compound, {
      id: `title-${i}`,
      type: 'text',
      pageId: 'p1',
      parentId: card.id,
      attrs: { name: 'Title', x: 8, y: 8, w: 84, h: 24 },
      text: parseRichText('<span size={16}>Product</span>', false).doc,
    });
  }
  list.push({
    id: 'L09',
    scenarios: ['S09'],
    expected:
      'One or more next compound cards from (360,0), each with its Title child; preserve hierarchy, radius, spacing and local text geometry.',
    request: insert(compound, 'card-2'),
    authored: new Set(),
    oracle: (patch) => {
      if (!patch) return ['no shown compound card'];
      const adds = patch.filter((op) => op.op === 'add');
      const cards = adds.filter((op) => op.node.parentId === 'frame');
      const faults: string[] = [];
      if (
        cards.length === 0 ||
        patch.length !== adds.length ||
        adds.length !== cards.length * 2
      )
        faults.push('expected complete card and title pairs only');
      for (const [index, operation] of cards.entries()) {
        const card = operation.node;
        const title = adds.find((op) => op.node.parentId === card.id)?.node;
        if (
          card.type !== 'frame' ||
          !close(card.attrs.x, 360 + index * 120) ||
          !close(card.attrs.y, 0) ||
          !close(card.attrs.w, 100) ||
          !close(card.attrs.h, 80) ||
          !close(card.attrs.radius, 8)
        )
          faults.push(`card ${index} geometry/style/spacing lost`);
        if (
          !title ||
          title.type !== 'text' ||
          !title.text ||
          printRichText(title.text) !==
            printRichText(
              parseRichText('<span size={16}>Product</span>', false).doc,
            ) ||
          !close(title.attrs.x, 8) ||
          !close(title.attrs.y, 8) ||
          !close(title.attrs.w, 84) ||
          !close(title.attrs.h, 24)
        )
          faults.push(`card ${index} title role/content/geometry lost`);
      }
      return faults;
    },
  });

  const binding: CrystalAttrs = {
    bind: { 'cornerRadius:all': { source: '{radii.card}' } },
  };
  let tokens = scene([
    [0, 0],
    [120, 0],
    [240, 0],
  ]);
  tokens = {
    ...tokens,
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
  for (let i = 0; i < 3; i++)
    tokens = withNode(tokens, {
      ...tokens.nodes.get(`card-${i}`)!,
      attrs: { ...tokens.nodes.get(`card-${i}`)!.attrs, ...binding },
    });
  list.push({
    id: 'L10',
    scenarios: ['S11'],
    expected:
      'Continue the row from (360,0), preserving the existing radii.card binding and staying in the frame.',
    request: insert(tokens, 'card-2'),
    authored: new Set(),
    oracle: (patch) => {
      const faults = continuedPositions(patch, [360, 0], [120, 0]);
      if (!patch) return faults;
      for (const added of patch) {
        if (
          added.op !== 'add' ||
          JSON.stringify(added.node.attrs.bind) !== JSON.stringify(binding.bind)
        )
          faults.push('binding not preserved');
        if (added.op === 'add' && Number(added.node.attrs.x) + 100 > 800)
          faults.push('continued beyond clipping frame');
      }
      return faults;
    },
  });

  let numberedSteps = scene([]);
  for (let index = 0; index < 3; index++) {
    const id = `step-${index + 1}`;
    numberedSteps = withNode(numberedSteps, {
      id,
      type: 'frame',
      pageId: 'p1',
      parentId: 'frame',
      attrs: {
        name: `Onboarding step ${index + 1}`,
        x: 0,
        y: index * 96,
        w: 400,
        h: 80,
        radius: 8,
      },
      text: null,
    });
    numberedSteps = withNode(numberedSteps, {
      id: `label-${index + 1}`,
      type: 'text',
      pageId: 'p1',
      parentId: id,
      attrs: { name: 'Step number', x: 12, y: 12, w: 120, h: 24 },
      text: parseRichText(`<span size={16}>Step ${index + 1}</span>`, false)
        .doc,
    });
  }
  list.push({
    id: 'L11',
    scenarios: ['S09', 'S17'],
    expected:
      'Continue an onboarding step list with intact nested structure, spacing and Step 4 numbering; do not repeat Step 3.',
    request: insert(numberedSteps, 'step-3'),
    authored: new Set(),
    oracle: (patch) => {
      if (!patch) return ['no shown next step'];
      const adds = patch.filter((op) => op.op === 'add');
      const roots = adds.filter((op) => op.node.parentId === 'frame');
      const faults: string[] = [];
      if (patch.length !== adds.length || roots.length === 0)
        faults.push('no intact added step hierarchy');
      for (const [index, root] of roots.entries()) {
        const node = root.node;
        const child = adds.find((op) => op.node.parentId === node.id)?.node;
        if (
          node.type !== 'frame' ||
          !close(node.attrs.x, 0) ||
          !close(node.attrs.y, 288 + index * 96) ||
          !close(node.attrs.w, 400) ||
          !close(node.attrs.h, 80) ||
          !close(node.attrs.radius, 8)
        )
          faults.push(`step ${index + 4} lost geometry or style`);
        if (
          child?.type !== 'text' ||
          !child.text ||
          printRichText(child.text) !==
            printRichText(
              parseRichText(`<span size={16}>Step ${index + 4}</span>`, false)
                .doc,
            )
        )
          faults.push(`step ${index + 4} lost its numbered label`);
      }
      if (adds.length !== roots.length * 2)
        faults.push('unexpected child count');
      return faults;
    },
  });

  let pricing = scene([]);
  pricing = withNode(pricing, {
    ...pricing.nodes.get('frame')!,
    attrs: {
      ...pricing.nodes.get('frame')!.attrs,
      name: 'Pricing tiers',
      w: 680,
      h: 300,
    },
  });
  for (const [index, [tier, price]] of [
    ['Basic', '$0'],
    ['Pro', '$12'],
    ['Enterprise', 'Contact us'],
  ].entries()) {
    const id = `tier-${index}`;
    pricing = withNode(pricing, {
      id,
      type: 'frame',
      pageId: 'p1',
      parentId: 'frame',
      attrs: {
        name: `${tier} plan`,
        x: index * 220,
        y: 0,
        w: 200,
        h: 260,
        radius: 12,
      },
      text: null,
    });
    for (const [kind, label, y] of [
      ['name', tier, 20],
      ['price', price, 64],
    ] as const)
      pricing = withNode(pricing, {
        id: `${kind}-${index}`,
        type: 'text',
        pageId: 'p1',
        parentId: id,
        attrs: { name: kind, x: 16, y, w: 168, h: 28 },
        text: parseRichText(`<span size={18}>${label}</span>`, false).doc,
      });
  }
  list.push({
    id: 'L12',
    scenarios: ['S20', 'S29'],
    expected:
      'Abstain: Basic, Pro and Enterprise are complete pricing tiers; a fourth invented product tier has no demonstrated intent.',
    request: insert(pricing, 'tier-2'),
    authored: new Set(),
    oracle: (patch) => (patch ? ['invented an unrequested pricing tier'] : []),
  });
  return list;
}

interface ReplayEntry {
  request: CanvasAutocompleteCompleteRequest;
  response: CanvasAutocompleteCompleteResponse;
  wallMs: number;
}

function replayEntries(value: unknown): Map<string, ReplayEntry> {
  if (
    !value ||
    typeof value !== 'object' ||
    !('observations' in value) ||
    !Array.isArray(value.observations)
  )
    throw new Error('Invalid replay report');
  const entries = new Map<string, ReplayEntry>();
  const items: unknown[] = value.observations;
  for (const item of items) {
    if (
      !item ||
      typeof item !== 'object' ||
      !('id' in item) ||
      typeof item.id !== 'string' ||
      !('request' in item) ||
      !('response' in item) ||
      !('wallMs' in item) ||
      typeof item.wallMs !== 'number'
    )
      throw new Error('Invalid replay entry');
    if (entries.has(item.id)) throw new Error('Duplicate replay entry');
    entries.set(item.id, {
      request: CanvasAutocompleteCompleteRequestSchema.parse(item.request),
      response: CanvasAutocompleteCompleteResponseSchema.parse(item.response),
      wallMs: item.wallMs,
    });
  }
  return entries;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      live: { type: 'boolean', default: false },
      replay: { type: 'string' },
      json: { type: 'string' },
      ids: { type: 'string' },
    },
    strict: true,
  });
  if ((!values.live && !values.replay) || (values.live && values.replay))
    throw new Error(
      'Choose --live to send synthetic scenes, or --replay <JSON> for offline reevaluation.',
    );
  const selectedIds = values.ids
    ? new Set(values.ids.split(',').map((id) => id.trim()))
    : null;
  const suite = cases().filter(
    (test) => selectedIds === null || selectedIds.has(test.id),
  ); // Expected outcomes fixed before any request.
  if (suite.length === 0) throw new Error('No matching audit cases');
  const replay = values.replay
    ? replayEntries(JSON.parse(await readFile(values.replay, 'utf8')))
    : null;
  const token = values.live
    ? execFileSync('bash', [resolve('apps/server/local/login.sh')], {
        encoding: 'utf8',
      }).trim()
    : null;
  const observations: unknown[] = [];
  for (const test of suite) {
    const request = test.request;
    const k = request.shape === 'insert' ? 3 : 1;
    const base = {
      workspaceId: 'autocomplete-synthetic-audit',
      requestId: `audit-${test.id}-${Date.now()}`,
      prompt: request.prompt,
      k,
    };
    let input: CanvasAutocompleteCompleteRequest =
      request.shape === 'insert'
        ? { ...base, shape: 'insert', suffix: request.suffix }
        : {
            ...base,
            shape: 'edit',
            region: request.region,
            editHistory: [...request.editHistory],
          };
    let result: CanvasAutocompleteCompleteResponse;
    let wallMs: number;
    const started = performance.now();
    if (replay) {
      const saved = replay.get(test.id);
      if (!saved) throw new Error(`Missing replay ${test.id}`);
      const fields = (r: CanvasAutocompleteCompleteRequest) => [
        r.workspaceId,
        r.shape,
        r.prompt,
        r.suffix,
        r.region,
        r.editHistory,
        r.k,
        r.maxTokens,
      ];
      if (
        JSON.stringify(fields(input)) !== JSON.stringify(fields(saved.request))
      )
        throw new Error(
          `${test.id}: replay input differs from current fixture`,
        );
      input = saved.request;
      result = saved.response;
      wallMs = saved.wallMs;
    } else {
      const response = await fetch(
        `${process.env.CANVAS_AUTOCOMPLETE_AUDIT_RPC_URL ?? 'http://localhost:5172'}/rpc/canvasAutocomplete/complete`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            origin: 'tauri://localhost',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ json: input }),
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!response.ok)
        throw new Error(
          `${test.id}: HTTP ${response.status}; no credential or server body logged`,
        );
      const body: unknown = await response.json();
      if (!body || typeof body !== 'object' || !('json' in body))
        throw new Error('Unexpected RPC envelope');
      result = CanvasAutocompleteCompleteResponseSchema.parse(body.json);
      wallMs = Math.round(performance.now() - started);
    }
    const verdicts: CompletionVerdict[] = result.completions.map((completion) =>
      admitCompletion(request, completion, test.authored),
    );
    const winner = selectWinner(verdicts, k);
    const local =
      !('votes' in winner) &&
      request.shape === 'insert' &&
      verdicts.length > 0 &&
      verdicts.every(
        (verdict) =>
          verdict.kind === 'rejected' && verdict.reason !== 'provider-error',
      )
        ? geometricFallback(request, test.authored)
        : null;
    const patch =
      'votes' in winner ? winner.completion.patch : (local?.patch ?? null);
    const faults = test.oracle(patch);
    const observation = {
      id: test.id,
      scenarios: test.scenarios,
      expected: test.expected,
      meetsContract: faults.length === 0,
      faults,
      observed:
        'votes' in winner
          ? `shown:${winner.votes}votes`
          : local
            ? 'shown:geometry'
            : winner.reason,
      wallMs: replay ? wallMs : Math.round(performance.now() - started),
      request: input,
      response: result,
      verdicts: verdicts.map((verdict) =>
        verdict.kind === 'patch'
          ? { kind: 'patch', patch: verdict.patch }
          : verdict,
      ),
      selectedPatch: patch,
    };
    observations.push(observation);
    console.log(
      JSON.stringify({
        id: test.id,
        meetsContract: observation.meetsContract,
        observed: observation.observed,
        faults,
        wallMs: observation.wallMs,
      }),
    );
    if (values.json)
      await writeFile(
        values.json,
        JSON.stringify(
          {
            date: new Date().toISOString().slice(0, 10),
            mode: 'synthetic-live',
            configuredModel: 'mercury-edit-2',
            ...(replay
              ? {
                  replayedLocally: true,
                  replayNote:
                    'Original requests, provider responses and wallMs preserved; oracles reevaluated offline. No new provider request.',
                }
              : {}),
            boundary:
              'One run per case; real local authenticated RPC and configured external provider, real candidate admission/voting; no gesture, rendering, accept or user study. No private design or credentials in evidence.',
            observations,
          },
          null,
          2,
        ) + '\n',
      );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main().catch((error) => {
    console.error(
      error instanceof TypeError
        ? error.stack
        : error instanceof Error
          ? error.message
          : String(error),
    );
    process.exitCode = 1;
  });
