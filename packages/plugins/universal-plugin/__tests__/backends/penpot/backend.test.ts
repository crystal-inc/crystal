import { describe, it, expect } from 'vitest';
import { createPenpotBackend } from '../../../src/backends/penpot';
import { createUniversal } from '../../../src/frontends/universal/universal';
import { solid, linearGradient, radialGradient } from '../../../src/paint';
import { stroke } from '../../../src/stroke';
import { Unavailable } from '../../../src/errors';
import type { DegradeWarning } from '../../../src/degrade';
import { createFakePenpot, type FakePage } from './_fakePenpot';

const rectsOf = (page: FakePage) => page.children.filter((c) => c.type === 'rectangle');

describe('createPenpotBackend — op stream → penpot.*', () => {
  it('materializes a rectangle with position, resize, corner + a linear-gradient fill', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    await universal.createRectangle({
      x: 10,
      width: 200,
      cornerRadius: 8,
      fills: [
        linearGradient({
          angle: 90,
          stops: [
            { color: '#ff0000', position: 0 },
            { color: '#0000ff', position: 1 },
          ],
        }),
      ],
    });

    const rects = rectsOf(page);
    expect(rects.length).toBe(1);
    const node = rects[0]!;
    expect(node.x).toBe(10);
    expect(node.width).toBe(200); // applied via node.resize(w, h)
    expect(node.borderRadius).toBe(8);

    const grad = node.fills[0]!.fillColorGradient!;
    expect(grad.type).toBe('linear');
    expect(grad.stops.length).toBe(2);
    // converted stops: `position` renamed to `offset`, hex carried onto `color`
    expect(grad.stops[0]!.offset).toBe(0);
    expect(grad.stops[0]!.color).toBe('#ff0000');
    expect(grad.stops[1]!.offset).toBe(1);
    expect(grad.stops[1]!.color).toBe('#0000ff');
    // box-normalized endpoints (points) from the CSS angle are present
    expect(typeof grad.startX).toBe('number');
    expect(typeof grad.endX).toBe('number');
  });

  it('maps a solid fill to { fillColor, fillOpacity }', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    await universal.createRectangle({ fills: [solid('#00ff00')] });

    const node = rectsOf(page)[0]!;
    expect(node.fills[0]).toEqual({ fillColor: '#00ff00', fillOpacity: 1 });
  });

  it('renders a radial-gradient fill NATIVELY — the capability figma degrades to Unavailable', async () => {
    // penpot renders radial natively — the capability figma degrades to Unavailable;
    // the SAME universal plugin does more on penpot.
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    await universal.createRectangle({
      fills: [
        radialGradient({
          stops: [
            { color: '#f00', position: 0 },
            { color: '#fff', position: 1 },
          ],
        }),
      ],
    });

    const node = rectsOf(page)[0]!;
    const grad = node.fills[0]!.fillColorGradient!;
    expect(grad.type).toBe('radial'); // NOT a throw — the win over figma
  });

  it('writes a NON-EMPTY solid stroke onto Shape.strokes; treats an EMPTY strokes array as a no-op', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    // penpot's Shape.strokes holds per-stroke width/alignment → a clean N:N map.
    await universal.createRectangle({
      strokes: [stroke({ color: '#000000', width: 2, align: 'outside' })],
    });
    const withStroke = rectsOf(page)[0]!;
    expect(withStroke.strokes.length).toBe(1);
    expect(withStroke.strokes[0]!.strokeColor).toBe('#000000');
    expect(withStroke.strokes[0]!.strokeWidth).toBe(2);
    expect(withStroke.strokes[0]!.strokeAlignment).toBe('outer'); // neutral 'outside' → penpot 'outer'

    // a create WITHOUT strokes materializes fine (empty = skip, not throw)
    await universal.createRectangle({ strokes: [] });
    expect(rectsOf(page).length).toBe(2);
  });

  it('rejects createLine (Unavailable) — penpot has no line primitive (honest per-host gap)', async () => {
    const { penpot } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    await expect(universal.createLine()).rejects.toThrow(Unavailable);
  });

  it('a dashed stroke with an arbitrary interval fires onDegrade (strokeDash) but still writes', async () => {
    // penpot has no dash-interval model (only a strokeStyle preset), so an arbitrary
    // dashPattern snaps to the nearest preset and REPORTS the loss through the runtime
    // onDegrade channel — the loss flows for free now that setStrokes surfaces the
    // converter's degrades. The stroke still lands (non-fatal).
    const { penpot, page } = createFakePenpot();
    const warnings: DegradeWarning[] = [];
    const universal = createUniversal(createPenpotBackend(penpot), { onDegrade: (w) => warnings.push(w) });

    const ref = await universal.createRectangle({
      strokes: [stroke({ color: '#000000', width: 2, dashPattern: [10, 3, 2] })],
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ field: 'strokeDash', host: 'penpot', ref });
    // ...but non-fatal: the stroke still lands (snapped to a preset).
    expect(rectsOf(page)[0]!.strokes.length).toBe(1);
    expect(rectsOf(page)[0]!.strokes[0]!.strokeStyle).toBe('dashed');
  });

  it('a solid stroke fires NO onDegrade — no false positive', async () => {
    const { penpot } = createFakePenpot();
    const warnings: DegradeWarning[] = [];
    const universal = createUniversal(createPenpotBackend(penpot), { onDegrade: (w) => warnings.push(w) });

    await universal.createRectangle({ strokes: [stroke({ color: '#000000', width: 2 })] });

    expect(warnings).toEqual([]);
  });

  it('inverts visible→hidden / locked→blocked on write, and back on hydrate read', async () => {
    const { penpot, page, selection, makeShape } = createFakePenpot();
    const backend = createPenpotBackend(penpot);
    const universal = createUniversal(backend);

    // WRITE polarity: neutral visible:false → hidden:true, locked:true → blocked:true
    await universal.createRectangle({ visible: false, locked: true });
    const created = rectsOf(page)[0]!;
    expect(created.hidden).toBe(true);
    expect(created.blocked).toBe(true);

    // READ polarity: seed the INVERSE stored shape, hydrate it back to neutral
    const seed = makeShape('rectangle');
    seed.hidden = true;
    seed.blocked = false;
    selection.length = 0;
    selection.push(seed);

    const sel = await backend.selection();
    const map = await backend.hydrate(sel);
    const snap = map.get(sel[0]!)!;
    expect(snap.visible).toBe(false); // !hidden
    expect(snap.locked).toBe(false); // blocked (pass-through)
  });

  it('selection() returns the seeded shape id', async () => {
    const { penpot, selection, makeShape } = createFakePenpot();
    const backend = createPenpotBackend(penpot);
    const seed = makeShape('rectangle');
    selection.push(seed);

    const sel = await backend.selection();
    expect(sel).toEqual([seed.id]);
  });
});
