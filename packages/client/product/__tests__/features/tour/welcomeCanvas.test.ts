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
import { KEY_TEXTURE_ID } from '@/features/tour/starter/keyTexture';
import { LAUNCH_FILM_ID } from '@/features/tour/starter/launchFilm';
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

  it('sets the cover and two numbered steps side by side, nothing written above them', () => {
    const doc = parsed();
    const steps = ['step-1', 'step-2'];
    // Layers lists the last child first, so this reads Cover, 1, 2 there.
    expect(childNames(doc, null)).toEqual(['2', '1', 'Cover']);
    const box = (id: string) => {
      const { x, y, w, h } = doc.nodes.get(id)?.attrs ?? {};
      return { x: Number(x), y: Number(y), w: Number(w), h: Number(h) };
    };
    const frames = ['cover', ...steps].map(box);
    expect(new Set(frames.map((frame) => frame.y))).toEqual(new Set([0]));
    const gaps = frames
      .slice(1)
      .map((frame, i) => frame.x - frames[i]!.x - frames[i]!.w);
    expect(new Set(gaps).size).toBe(1);
    expect(gaps[0]).toBeGreaterThan(0);
    // Each step opens with its own title and lead, inside the frame.
    for (const step of steps) {
      expect(childNames(doc, step)[0]).toBe('Header');
      expect(childNames(doc, `${step}-header`)).toEqual(['Title', 'Lead']);
    }
    // Inside each step its items stack in one column: a badge, the illustration, a caption.
    expect(steps.map((step) => doc.nodes.get(step)?.attrs.layout)).toEqual([
      'column',
      'column',
    ]);
    expect(childNames(doc, 'step-1')).toEqual([
      'Header',
      'Components and variants',
      'Tokens and themes',
      'Auto layout',
      'Import and export',
    ]);
    expect(childNames(doc, 'step-2')).toEqual([
      'Header',
      'More than shaders',
      'Agent',
      'MCP',
    ]);
    for (const id of [
      'components',
      'tokens',
      'layout',
      'transfer',
      'effects',
      'agent',
      'mcp',
    ])
      expect(childNames(doc, `item-${id}`).slice(1)).toEqual([
        'Illustration',
        'Caption',
      ]);
    // Each item carries its place in the step on a badge: 1–4, then 1–3.
    expect(childNames(doc, 'item-components')[0]).toBe('1');
    expect(childNames(doc, 'item-transfer')[0]).toBe('4');
    expect(childNames(doc, 'item-mcp')[0]).toBe('3');
    // Captions, not sticky notes.
    expect(welcomeCanvasText(KEYS)).not.toContain('name="Note"');
    expect(doc.tokenSets.map((set) => set.id)).toEqual([
      'brand',
      'light',
      'dark',
    ]);
  });

  it('offers only the formats Crystal exports', () => {
    const text = welcomeCanvasText(KEYS);
    expect(text).not.toMatch(/HTML/);
    for (const format of ['PNG', 'JPG', 'SVG', 'PDF', 'MP4'])
      expect(text).toMatch(new RegExp(`>${format}<`));
  });

  it('gives the in-app agent and MCP the same prompt', () => {
    const text = welcomeCanvasText(KEYS);
    expect(
      text.match(
        /Design a pricing page for Lumen.{0,12}, with three plans and a yearly toggle\./g,
      ),
    ).toHaveLength(2);
    expect(text).toContain('Describe a screen and the agent builds it');
    expect(text).not.toContain('Six things worth knowing');
  });

  it('defines every program it uses: the cover, the key texture and the GPU tiles', () => {
    const doc = parsed();
    const ids = [
      COBALT_FIELD_ID,
      KEY_TEXTURE_ID,
      LIGHT_FIELD_ID,
      HALFTONE_FLOW_ID,
      POINTER_LENS_ID,
      LAUNCH_FILM_ID,
    ];
    expect([...(doc.programs?.keys() ?? [])].sort()).toEqual(ids.sort());
    const used = new Set(
      JSON.stringify([...doc.nodes.values()].map((node) => node.attrs)).match(
        /"programId":"[^"]+"/g,
      ),
    );
    expect(used.size).toBe(6);
  });

  it('shows the button as one component with six variants', () => {
    expect(childNames(parsed(), 'btn-set')).toEqual([
      'Pill',
      'Ghost',
      'Cobalt',
      'Halftone',
      'Mist',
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
    expect(fetch).toHaveBeenCalledTimes(2);
    const unpacked = unpack(new Uint8Array(await file.arrayBuffer()));
    expect(unpacked.ok && unpacked.bundle.images.size).toBe(2);
  });
});
