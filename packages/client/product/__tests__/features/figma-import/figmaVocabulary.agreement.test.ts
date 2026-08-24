/**
 * The two paths, asked the same questions, side by side.
 *
 * This is the test CRY-168 exists for. Two converters in this repository read
 * Figma values — the `.fig` importer here, and `@crystal/universal-plugin`'s figma
 * converter that canvas sync runs against a live document — and they answered
 * differently until they shared a table. Nobody noticed until a real document went
 * through and a live session reported `0 in sync` on a page holding one frame and
 * one rectangle.
 *
 * The rule being pinned, from the ticket: **sync must not be stricter than import
 * on the same data.** A designer who gets one Crystal from a `.fig` import and a
 * different one from a live sync is looking at a bug, whichever behaviour is
 * individually defensible. So wherever the SDK produces a reading, the importer
 * must produce the SAME reading — and where the SDK refuses, the refusal has to be
 * a row the shared table NAMES as one-sided, never an accident.
 *
 * The corpus is DERIVED from the shared tables rather than typed out, so a
 * spelling added there is asked about here without anyone remembering to.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  convertStrokeToNeutral,
  figmaBlendModeToNeutral,
  figmaCapToNeutral,
  figmaConstraintToNeutral,
  figmaConverter,
  figmaScaleModeToNeutral,
  type FigmaStrokeAlign,
} from '@crystal/universal-plugin/convert/figma';
import {
  FIGMA_BLEND_MODES,
  FIGMA_CONSTRAINTS,
  FIGMA_IMAGE_SCALE_MODES,
  FIGMA_PAINT_KINDS,
  FIGMA_STROKE_ALIGNS,
  FIGMA_STROKE_CAPS,
  figmaSpellings,
  readFigmaBlendMode,
} from '@crystal/universal-plugin/vocabulary/figma';
import { convertBlendMode } from '@/features/figma-import/convertBlendMode';
import { convertConstraints } from '@/features/figma-import/convertConstraints';
import {
  convertFills,
  convertImageFit,
  convertStrokes,
} from '@/features/figma-import/convertPaint';
import type { FigmaNodeChange, FigmaPaint } from '@/features/figma-import/parseFigFile';

const RED = { r: 1, g: 0, b: 0, a: 1 };
const STOPS = [{ color: RED, position: 0 }, { color: RED, position: 1 }];
const paint = (over: Partial<FigmaPaint>): FigmaPaint => ({ type: 'SOLID', color: RED, ...over });

/** What a converter did: the value it produced, or the refusal it raised. */
type Outcome = { read: string } | { refused: string };

const attempt = (run: () => string): Outcome => {
  try {
    return { read: run() };
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  }
};

describe('blend mode — the disagreement this ticket exists to end', () => {
  it("reads figma's default container blend as normal on BOTH paths", () => {
    // The whole ticket in three lines. PASS_THROUGH is on every frame and group of
    // every real document; the SDK used to refuse it and the importer never did.
    expect(convertBlendMode('PASS_THROUGH')).toBe('normal');
    expect(figmaBlendModeToNeutral('PASS_THROUGH')).toBe('normal');
  });

  for (const spelling of figmaSpellings(FIGMA_BLEND_MODES)) {
    it(`${spelling}: the importer is never stricter than the SDK`, () => {
      const push = vi.fn();
      const importer = convertBlendMode(spelling, push);
      const sdk = attempt(() => figmaBlendModeToNeutral(spelling));

      if ('read' in sdk) {
        // The SDK has a reading, so the importer must have the same one — this is
        // the assertion that would have caught the original PASS_THROUGH split.
        expect(importer).toBe(sdk.read);
        expect(push).not.toHaveBeenCalled();
        return;
      }

      // The SDK refused. That is only legitimate for a row the table NAMES as
      // outside the neutral vocabulary, and the importer must still read it —
      // being stricter is the failure this test forbids, in the other direction.
      const canonical = readFigmaBlendMode(spelling);
      expect(canonical, `${spelling} refused with no row to explain it`).toBeDefined();
      expect(FIGMA_BLEND_MODES[canonical!].neutral).toBe(false);
      expect(importer).toBe(canonical);
      expect(push).not.toHaveBeenCalled();
    });
  }

  it('a spelling NEITHER side accounts for is refused by one and reported by the other', () => {
    const push = vi.fn();
    expect(convertBlendMode('PLUS_LIGHTER', push)).toBe('normal');
    expect(push).toHaveBeenCalledWith('Blend mode', expect.stringContaining('PLUS_LIGHTER'));
    expect(() => figmaBlendModeToNeutral('PLUS_LIGHTER')).toThrow(/no neutral reading/);
  });
});

describe('constraints — both paths, every value', () => {
  const nc = (h: string): FigmaNodeChange =>
    ({ horizontalConstraint: h, verticalConstraint: 'STRETCH' }) as FigmaNodeChange;

  for (const spelling of figmaSpellings(FIGMA_CONSTRAINTS)) {
    it(`${spelling} reads the same on both paths`, () => {
      const push = vi.fn();
      expect(convertConstraints(nc(spelling), push)?.horizontal).toBe(
        figmaConstraintToNeutral(spelling as ConstraintType),
      );
      expect(push).not.toHaveBeenCalled();
    });
  }
});

describe('stroke cap — both paths, every spelling figma has', () => {
  const capOf = (cap: string) =>
    convertStrokes([{ type: 'SOLID', color: RED }], 2, 'CENTER', undefined, [4, 4], cap)[0]?.dashCap;

  for (const spelling of figmaSpellings(FIGMA_STROKE_CAPS)) {
    it(`${spelling} reads the same on both paths`, () => {
      expect(capOf(spelling)).toBe(figmaCapToNeutral(spelling as StrokeCap));
    });
  }

  it('a cap neither side accounts for falls back to butt on both, rather than one refusing', () => {
    // Deliberate agreement rather than coincidence: an endpoint decoration is not
    // the stroke, so refusing the whole value over one would make sync stricter
    // than import on data import handles fine.
    expect(capOf('SOME_FUTURE_CAP')).toBe('butt');
    expect(figmaCapToNeutral('SOME_FUTURE_CAP' as never)).toBe('butt');
  });
});

describe('stroke alignment — both paths, every spelling', () => {
  const alignOf = (align: string) =>
    convertStrokes([{ type: 'SOLID', color: RED }], 2, align)[0]?.position;

  const sdkAlignOf = (align: FigmaStrokeAlign) =>
    convertStrokeToNeutral({
      paint: { type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1 },
      weight: 2,
      align,
    }).align;

  for (const spelling of figmaSpellings(FIGMA_STROKE_ALIGNS)) {
    it(`${spelling} reads the same on both paths`, () => {
      expect(alignOf(spelling)).toBe(sdkAlignOf(spelling as FigmaStrokeAlign));
    });
  }

  it('an alignment neither side accounts for reads as center on both', () => {
    expect(alignOf('SOME_FUTURE_ALIGN')).toBe('center');
    expect(sdkAlignOf('SOME_FUTURE_ALIGN' as never)).toBe('center');
  });
});

describe('image scale mode — two spellings of one decision, landing on one row', () => {
  for (const spelling of figmaSpellings(FIGMA_IMAGE_SCALE_MODES)) {
    it(`${spelling}: both paths land on the same table row`, () => {
      // The two consumers deliberately use different words — the SDK keeps figma's
      // own (`fill`), Crystal's engine uses the CSS one (`cover`) — so agreement is
      // "the same ROW", not "the same string". The row is where FILL-means-cover is
      // stated once.
      const neutral = figmaScaleModeToNeutral(spelling as ImagePaint['scaleMode']);
      expect(convertImageFit(spelling)).toBe(FIGMA_IMAGE_SCALE_MODES[neutral].fit);
    });
  }
});

describe('gradient transform — one flattening order, two input shapes', () => {
  it('both paths flatten the same matrix to the same six numbers', () => {
    // The `.fig` file format spells the matrix as six named fields and the Plugin
    // API spells it as two rows of three, so each side adapts its own input shape.
    // The ORDER those six flatten into is one decision, and drift in it would be
    // invisible — a gradient would simply come out sheared. Same matrix, both
    // routes, same answer.
    const importer = convertFills([
      paint({
        type: 'GRADIENT_LINEAR',
        stops: STOPS,
        transform: { m00: 0.8, m01: 0.1, m02: 0.2, m10: -0.1, m11: 0.9, m12: 0.3 },
      }),
    ])[0]?.paint;

    const sdk = figmaConverter.paintToNeutral({
      type: 'GRADIENT_LINEAR',
      gradientTransform: [
        [0.8, 0.1, 0.2],
        [-0.1, 0.9, 0.3],
      ],
      gradientStops: [{ position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }],
    });

    const flat = [0.8, 0.1, 0.2, -0.1, 0.9, 0.3];
    expect(importer?.type === 'linear-gradient' ? importer.transform : undefined).toEqual(flat);
    expect(sdk.type === 'linear-gradient' ? sdk.transform : undefined).toEqual(flat);
  });

  it('the two ANGLE projections are deliberately different, and neither is the shared decision', () => {
    // Recorded so nobody merges them on the strength of the case above. This SDK
    // wants the CSS bearing (0° up, 90° right) read off row 0; Crystal's renderer
    // wants a screen-space angle (0° left→right) recovered by inverting the matrix
    // and walking the gradient line. For the identity matrix that is 90° against
    // 0° — two answers to two questions, not one written twice.
    const identity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
    const importer = convertFills([paint({ type: 'GRADIENT_LINEAR', stops: STOPS, transform: identity })])[0]?.paint;
    const sdk = figmaConverter.paintToNeutral({
      type: 'GRADIENT_LINEAR',
      gradientTransform: [
        [1, 0, 0],
        [0, 1, 0],
      ],
      gradientStops: [{ position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }],
    });

    expect(importer?.type === 'linear-gradient' ? importer.angle : undefined).toBe(0);
    expect(sdk.type === 'linear-gradient' ? sdk.angle : undefined).toBe(90);
  });
});

describe('paint kind — both paths, and every one-sided reading named', () => {
  it('every paint kind the table declares is exercised by a case in this file', () => {
    // The cases below are written one by one, because each side's route into them
    // differs. This asserts none was forgotten when a row was added.
    const asked = new Set([
      'solid',
      'linear-gradient',
      'radial-gradient',
      'angular-gradient',
      'diamond-gradient',
      'image',
      'emoji',
    ]);
    expect([...asked].sort()).toEqual(Object.keys(FIGMA_PAINT_KINDS).sort());
  });

  const importerKind = (p: FigmaPaint) => convertFills([p])[0]?.paint.type;

  it('SOLID reads as a solid paint on both paths', () => {
    expect(importerKind(paint({ type: 'SOLID' }))).toBe('solid');
    expect(figmaConverter.paintToNeutral({ type: 'SOLID', color: { r: 1, g: 0, b: 0 } }).type).toBe('solid');
  });

  it('GRADIENT_LINEAR reads as a linear gradient on both paths', () => {
    expect(importerKind(paint({ type: 'GRADIENT_LINEAR', stops: STOPS }))).toBe('linear-gradient');
    expect(
      figmaConverter.paintToNeutral({
        type: 'GRADIENT_LINEAR',
        gradientTransform: [
          [1, 0, 0],
          [0, 1, 0],
        ],
        gradientStops: [{ position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }],
      }).type,
    ).toBe('linear-gradient');
  });

  it('GRADIENT_RADIAL: the importer reads it, and the SDK refuses under a name the registry carries', () => {
    // Not a silent disagreement — a NAMED one. The importer has a radial gradient
    // and reads it; figma can neither write nor read one, and now says so under
    // `node.radialGradientFill`, whose registry cell is `unavailable` on figma.
    // Before CRY-168 that name existed nowhere but the throw itself.
    expect(importerKind(paint({ type: 'GRADIENT_RADIAL', stops: STOPS }))).toBe('radial-gradient');
    const sdk = attempt(
      () => figmaConverter.paintToNeutral({ type: 'GRADIENT_RADIAL' } as never).type,
    );
    expect(sdk).toEqual({ refused: expect.stringContaining(FIGMA_PAINT_KINDS['radial-gradient'].capability!) });
  });

  for (const kind of ['angular-gradient', 'diamond-gradient'] as const) {
    it(`${FIGMA_PAINT_KINDS[kind].figma}: the importer reads it and the table says only it can`, () => {
      expect(importerKind(paint({ type: FIGMA_PAINT_KINDS[kind].figma, stops: STOPS }))).toBe(kind);
      // The neutral model has no member for it, so there is nothing for the SDK to
      // read into and no capability to name — stated in the table, not left out.
      expect(FIGMA_PAINT_KINDS[kind].neutral).toBe(false);
      expect(FIGMA_PAINT_KINDS[kind].capability).toBeNull();
      expect(FIGMA_PAINT_KINDS[kind].note).toBeTruthy();
    });
  }

  it('EMOJI is a `.fig` file-format paint the Plugin API never surfaces, and the table says so', () => {
    const push = vi.fn();
    expect(convertFills([paint({ type: 'EMOJI' })], push)).toEqual([]);
    expect(push).toHaveBeenCalledWith('Emoji fill', expect.stringContaining('emoji'));
    expect(FIGMA_PAINT_KINDS.emoji.neutral).toBe(false);
    expect(FIGMA_PAINT_KINDS.emoji.note).toContain('FILE-FORMAT');
  });

  it('IMAGE is read by the SDK and PROMOTED by the importer — a difference of shape, not of meaning', () => {
    // The importer does not drop an image fill: `convertNode` promotes the node to
    // an engine `image` node, so `convertFills` deliberately skips it and pushes no
    // warning. Both sides carry the image; only where it lands differs.
    const push = vi.fn();
    expect(convertFills([paint({ type: 'IMAGE' })], push)).toEqual([]);
    expect(push).not.toHaveBeenCalled();
    expect(
      figmaConverter.paintToNeutral({ type: 'IMAGE', imageHash: 'abc', scaleMode: 'FILL' }).type,
    ).toBe('image');
  });
});
