import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import {
  applyPatch,
  diff,
  fromWorkspace,
  parentKey,
  parse,
  planAssetRestore,
  referencedImageKeys,
  unpack,
} from '@repo/crystal-format';
import {
  encodeNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COBALT_FIELD_ID } from '@/features/tour/starter/cobaltField';
import {
  HALFTONE_FLOW_ID,
  LIGHT_FIELD_ID,
  POINTER_LENS_ID,
} from '@/features/tour/starter/landingPrograms';
import {
  claimStarterCanvas,
  requestStarterCanvas,
  settleStarterCanvas,
} from '@/features/tour/starter/starterCanvasRequest';
import {
  welcomeCanvasFile,
  welcomeCanvasText,
} from '@/features/tour/starter/welcomeCanvas';
import {
  welcomeImageKeys,
  type WelcomeImages,
} from '@/features/tour/starter/welcomeImages';

const ASSETS = resolve(__dirname, '../../../src/assets/img/welcome');
const asset = (file: string) =>
  new Uint8Array(readFileSync(resolve(ASSETS, file)));

const IMAGES: WelcomeImages = {
  artCobalt: asset('art-cobalt.webp'),
  artSmoke: asset('art-smoke.webp'),
  lumenPricing: asset('lumen-pricing.webp'),
};
const KEYS = welcomeImageKeys(IMAGES);

function parsed() {
  const result = parse(welcomeCanvasText(KEYS), { mode: 'strict' });
  if (!result.ok) throw new Error('welcome canvas did not parse');
  return result.doc;
}

const childNames = (doc: ReturnType<typeof parsed>, parent: string | null) =>
  (doc.childOrder.get(parentKey('welcome', parent)) ?? []).map(
    (id) => doc.nodes.get(id)?.attrs.name,
  );

describe('welcome canvas', () => {
  it('parses strictly, with nothing dropped or repaired', () => {
    const result = parse(welcomeCanvasText(KEYS), { mode: 'strict' });
    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('holds the cover and the board side by side, each under its headline', () => {
    const doc = parsed();
    expect(childNames(doc, null)).toEqual([
      'Headline',
      'Lede',
      'Cover',
      'Headline',
      'Lede',
      'Board',
    ]);
    const box = (id: string) => {
      const { x, y, w } = doc.nodes.get(id)?.attrs ?? {};
      return { x, y, w };
    };
    const cover = box('cover');
    const board = box('board');
    expect(board.y).toBe(cover.y);
    expect(board.x).toBeGreaterThan(Number(cover.x) + Number(cover.w));
    for (const [frame, at] of [
      ['cover', cover],
      ['board', board],
    ] as const) {
      const title = box(`${frame}-headline-title`);
      expect(title.x).toBe(at.x);
      expect(Number(title.y)).toBeLessThan(Number(at.y));
    }
    expect(childNames(doc, 'board')).toEqual(['Intro', 'Lessons']);
    const cards = [
      'card-components',
      'card-tokens',
      'card-layout',
      'card-effects',
      'card-import',
      'card-export',
      'card-mcp',
    ].map((id) => doc.nodes.get(id)?.attrs.name);
    expect(cards).toEqual([
      'Components',
      'Tokens and themes',
      'Auto layout',
      'GPU effects',
      'Import',
      'Export',
      'MCP',
    ]);
    expect(doc.tokenSets.map((set) => set.id)).toEqual([
      'brand',
      'light',
      'dark',
    ]);
  });

  it('defines every program it uses: the cover and the three GPU tiles', () => {
    const doc = parsed();
    const ids = [
      COBALT_FIELD_ID,
      LIGHT_FIELD_ID,
      HALFTONE_FLOW_ID,
      POINTER_LENS_ID,
    ];
    expect([...(doc.programs?.keys() ?? [])].sort()).toEqual(ids.sort());
    const used = new Set(
      JSON.stringify([...doc.nodes.values()].map((node) => node.attrs)).match(
        /"programId":"[^"]+"/g,
      ),
    );
    expect(used.size).toBe(4);
  });

  it('shows the button as one component with five variants', () => {
    expect(childNames(parsed(), 'btn-set')).toEqual([
      'Pill',
      'Ghost',
      'Cobalt',
      'Shader',
      'Arrow',
    ]);
  });

  it('writes into a workspace with nothing rejected', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'welcome-canvas',
    });
    try {
      const result = await applyPatch(
        workspace,
        diff(fromWorkspace(workspace), parsed()),
        { label: 'Welcome canvas' },
      );
      expect(result.rejected).toEqual([]);
      expect(workspace.propertySourceDiagnostics.getAll()).toEqual([]);
      // The native snapshot validator re-canonicalizes every text doc; `look` renders through it.
      const graph = workspace.getPage('welcome')!.sceneGraph;
      expect(() =>
        parseNativeSceneSnapshot(
          encodeNativeSceneSnapshot(graph, graph.getRootIds()),
        ),
      ).not.toThrow();
    } finally {
      await workspace.destroy();
    }
  });

  it('keeps its copy free of em dashes', () => {
    expect(welcomeCanvasText(KEYS)).not.toContain('—');
  });

  it('packs its images under their content keys, each one it names resolvable', async () => {
    const file = welcomeCanvasFile(IMAGES);
    expect(file.name).toBe('Welcome to Crystal.crystal');
    const unpacked = unpack(new Uint8Array(await file.arrayBuffer()));
    if (!unpacked.ok) throw new Error(unpacked.error);
    const { bundle } = unpacked;
    expect(bundle.text).toBe(welcomeCanvasText(KEYS));
    expect([...bundle.images.keys()].sort()).toEqual(
      Object.values(KEYS).sort(),
    );
    expect(bundle.images.get(KEYS.lumenPricing)).toEqual(IMAGES.lumenPricing);
    const doc = parsed();
    expect([...referencedImageKeys(doc)].sort()).toEqual(
      Object.values(KEYS).sort(),
    );
    expect(planAssetRestore(bundle.images, doc)).toEqual({
      missing: [],
      linked: [],
    });
  });
});

describe('starter canvas request', () => {
  it('is claimed once, by the account it was made for', () => {
    requestStarterCanvas('user-a');
    expect(claimStarterCanvas('user-b')).toBe(false);
    expect(claimStarterCanvas('user-a')).toBe(true);
    expect(claimStarterCanvas('user-a')).toBe(false);
    settleStarterCanvas();
    expect(claimStarterCanvas('user-a')).toBe(false);
  });
});

describe('prepareWelcomeCanvas', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads the images and builds the file once, handing every caller the same one', async () => {
    const fetch = vi.fn((url: string) =>
      Promise.resolve(new Response(asset(basename(url).split('?')[0]!))),
    );
    vi.stubGlobal('fetch', fetch);
    const { prepareWelcomeCanvas } =
      await import('@/features/tour/starter/prepareWelcomeCanvas');
    const first = prepareWelcomeCanvas();
    expect(prepareWelcomeCanvas()).toBe(first);
    const file = await first;
    expect(file.name).toBe('Welcome to Crystal.crystal');
    expect(fetch).toHaveBeenCalledTimes(3);
    const unpacked = unpack(new Uint8Array(await file.arrayBuffer()));
    expect(unpacked.ok && unpacked.bundle.images.size).toBe(3);
  });
});
