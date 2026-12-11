import { parentKey, parse, unpack } from '@repo/crystal-format';
import { describe, expect, it } from 'vitest';
import { COBALT_FIELD_ID } from '@/features/tour/starter/cobaltField';
import {
  claimStarterCanvas,
  requestStarterCanvas,
  settleStarterCanvas,
} from '@/features/tour/starter/starterCanvasRequest';
import {
  welcomeCanvasFile,
  welcomeCanvasText,
} from '@/features/tour/starter/welcomeCanvas';

describe('welcome canvas', () => {
  it('parses strictly, with nothing dropped or repaired', () => {
    const result = parse(welcomeCanvasText(), { mode: 'strict' });
    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('holds the cover, one card per lesson, its tokens and the live field', () => {
    const result = parse(welcomeCanvasText(), { mode: 'strict' });
    if (!result.ok) throw new Error('welcome canvas did not parse');
    const { doc } = result;
    const names = (doc.childOrder.get(parentKey('welcome', null)) ?? []).map(
      (id) => doc.nodes.get(id)?.attrs.name,
    );
    expect(names).toEqual(['Cover', 'Learn']);
    const lessons = ['learn-row-0', 'learn-row-1'].flatMap((row) =>
      (doc.childOrder.get(parentKey('welcome', row)) ?? []).map(
        (id) => doc.nodes.get(id)?.attrs.name,
      ),
    );
    expect(lessons).toEqual([
      'Tokens and themes',
      'Components',
      'Shaders',
      'Auto layout',
      'Import',
      'Export',
    ]);
    expect([...(doc.programs?.keys() ?? [])]).toEqual([COBALT_FIELD_ID]);
    expect(doc.tokenSets.map((set) => set.id)).toEqual([
      'brand',
      'light',
      'dark',
    ]);
  });

  it('draws the mark at the size it is given, from the product mark', () => {
    const result = parse(welcomeCanvasText(), { mode: 'strict' });
    if (!result.ok) throw new Error('welcome canvas did not parse');
    const glyph = result.doc.nodes.get('brand-mark-glyph');
    expect(glyph).toMatchObject({ type: 'path' });
    const xs = JSON.stringify(glyph).match(/"x":-?[\d.]+/g) ?? [];
    const widest = Math.max(...xs.map((x) => Number(x.slice(4))));
    expect(widest).toBeLessThanOrEqual(96);
    expect(widest).toBeGreaterThan(90);
  });

  it('shows the button component with copies of it', () => {
    const result = parse(welcomeCanvasText(), { mode: 'strict' });
    if (!result.ok) throw new Error('welcome canvas did not parse');
    const copies = [...result.doc.nodes.values()].filter(
      (node) => node.attrs.of === 'learn-button-main',
    );
    expect(copies).toHaveLength(2);
  });

  it('packs as a .crystal file the import reads back', async () => {
    const file = welcomeCanvasFile();
    expect(file.name).toBe('Welcome to Crystal.crystal');
    const unpacked = unpack(new Uint8Array(await file.arrayBuffer()));
    expect(unpacked.ok && unpacked.bundle.text).toBe(welcomeCanvasText());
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
  it('builds the file once and hands every caller the same one', async () => {
    const { prepareWelcomeCanvas } =
      await import('@/features/tour/starter/prepareWelcomeCanvas');
    const first = prepareWelcomeCanvas();
    expect(prepareWelcomeCanvas()).toBe(first);
    expect((await first).name).toBe('Welcome to Crystal.crystal');
  });
});
