import { describe, it, expect } from 'vitest';
import { buildMarkStyle, textSchema } from '../../../src/nodes/text/schema';

describe('textSchema', () => {
  it('has doc, paragraph, text node types', () => {
    expect(textSchema.nodes.doc).toBeDefined();
    expect(textSchema.nodes.paragraph).toBeDefined();
    expect(textSchema.nodes.text).toBeDefined();
  });

  it('paragraph has textAlign, paragraphSpacing, and paragraphIndent attrs with defaults', () => {
    const p = textSchema.nodes.paragraph!.create();
    expect(p.attrs.textAlign).toBe('left');
    expect(p.attrs.paragraphSpacing).toBe(0);
    expect(p.attrs.paragraphIndent).toBe(0);
  });

  it('paragraphIndent round-trips through PM JSON', () => {
    const p = textSchema.nodes.paragraph!.create({
      textAlign: 'left',
      paragraphSpacing: 12,
      paragraphIndent: 24,
    });
    const json = p.toJSON();
    expect(json.attrs?.paragraphIndent).toBe(24);
    const rehydrated = textSchema.nodeFromJSON(json);
    expect(rehydrated.attrs.paragraphIndent).toBe(24);
  });

  it('doc accepts an empty paragraph', () => {
    const doc = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(),
    ]);
    expect(doc.childCount).toBe(1);
    expect(doc.firstChild?.type.name).toBe('paragraph');
  });
});

describe('textSchema lists', () => {
  it('has bullet_list, ordered_list, list_item node types', () => {
    expect(textSchema.nodes.bullet_list).toBeDefined();
    expect(textSchema.nodes.ordered_list).toBeDefined();
    expect(textSchema.nodes.list_item).toBeDefined();
  });

  it('bullet_list has bulletStyle attr with default "dot"', () => {
    const list = textSchema.nodes.bullet_list!.create();
    expect(list.attrs.bulletStyle).toBe('dot');
  });

  it('ordered_list has order attr with default 1', () => {
    const list = textSchema.nodes.ordered_list!.create();
    expect(list.attrs.order).toBe(1);
  });

  it('list_item has listSpacing attr defaulting to 0 and listStyle defaulting to null', () => {
    const item = textSchema.nodes.list_item!.create(null, [
      textSchema.nodes.paragraph!.create(),
    ]);
    expect(item.attrs.listSpacing).toBe(0);
    expect(item.attrs.listStyle).toBeNull();
  });

  it('listSpacing round-trips through PM JSON', () => {
    const item = textSchema.nodes.list_item!.create({ listSpacing: 8 }, [
      textSchema.nodes.paragraph!.create(),
    ]);
    const json = item.toJSON();
    expect(json.attrs?.listSpacing).toBe(8);
    const rehydrated = textSchema.nodeFromJSON(json);
    expect(rehydrated.attrs.listSpacing).toBe(8);
  });

  it('doc can hold paragraph + bullet_list mixed', () => {
    const doc = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(),
      textSchema.nodes.bullet_list!.create(null, [
        textSchema.nodes.list_item!.create(null, [
          textSchema.nodes.paragraph!.create(),
        ]),
      ]),
    ]);
    expect(doc.childCount).toBe(2);
    expect(doc.child(0).type.name).toBe('paragraph');
    expect(doc.child(1).type.name).toBe('bullet_list');
  });
});

describe('textSchema marks', () => {
  it.each([
    ['fontSize', 16],
    ['fontFamily', 'Inter'],
    ['fontWeight', 400],
    ['fontStyle', 'normal'],
    ['color', '#000000'],
    ['textDecoration', 'none'],
    ['textCase', 'none'],
    ['textDecorationStyle', null],
    ['textDecorationOffset', null],
    ['textDecorationThickness', null],
    ['textDecorationColor', null],
    ['textDecorationSkipInk', null],
    ['hyperlink', null],
  ])(
    'mark %s has default value %j and tokenRef default null',
    (name, defaultValue) => {
      const mark = textSchema.marks[name]!.create();
      expect(mark.attrs.value).toEqual(defaultValue);
      expect(mark.attrs.tokenRef).toBeNull();
    },
  );

  it('lineHeight defaults to { unit: "auto" } and accepts px / percent variants', () => {
    const autoMark = textSchema.marks.lineHeight.create();
    expect(autoMark.attrs.value).toEqual({ unit: 'auto' });

    const pxMark = textSchema.marks.lineHeight.create({
      value: { unit: 'px', value: 24 },
      tokenRef: null,
    });
    expect(pxMark.attrs.value).toEqual({ unit: 'px', value: 24 });

    const percentMark = textSchema.marks.lineHeight.create({
      value: { unit: 'percent', value: 150 },
      tokenRef: null,
    });
    expect(percentMark.attrs.value).toEqual({ unit: 'percent', value: 150 });
  });

  it('letterSpacing defaults to the canonical 0% and accepts a px variant', () => {
    const defaultMark = textSchema.marks.letterSpacing.create();
    expect(defaultMark.attrs.value).toEqual({ unit: 'percent', value: 0 });

    const pxMark = textSchema.marks.letterSpacing.create({
      value: { unit: 'px', value: 5 },
      tokenRef: null,
    });
    expect(pxMark.attrs.value).toEqual({ unit: 'px', value: 5 });
  });

  it('textTransform mark no longer exists (renamed to textCase)', () => {
    // Guard against accidental re-introduction of the old name. textCase is
    // the new run-level case-styling mark.
    expect(textSchema.marks.textTransform).toBeUndefined();
    expect(textSchema.marks.textCase).toBeDefined();
  });

  it('hyperlink mark carries url / node value through round-trip', () => {
    const m = textSchema.marks.hyperlink.create({
      value: { type: 'url', value: 'https://example.com' },
      tokenRef: null,
    });
    expect(m.attrs.value).toEqual({
      type: 'url',
      value: 'https://example.com',
    });
  });

  it('marks can carry tokenRef', () => {
    const m = textSchema.marks.fontSize.create({
      value: 24,
      tokenRef: 'var.headline.size',
    });
    expect(m.attrs.value).toBe(24);
    expect(m.attrs.tokenRef).toBe('var.headline.size');
  });

  // -------------------------------------------------------------------------
  // buildMarkStyle — pure CSS encoder so PM's metric-affecting marks paint
  // an invisible DOM whose getBoundingClientRect matches the rendered canvas.
  // The shape of these strings is consumed by `extractRuns` (canvas side)
  // for the values themselves, not for parsing; the unit tests here lock
  // down the CSS encoding so the editable and the canvas can't drift.
  // -------------------------------------------------------------------------

  describe('buildMarkStyle', () => {
    it('fontSize → font-size:Npx', () => {
      expect(buildMarkStyle('fontSize', 16)).toBe('font-size:16px');
      expect(buildMarkStyle('fontSize', 24)).toBe('font-size:24px');
    });

    it('fontSize 0 or non-number → null (avoid emitting nonsense)', () => {
      expect(buildMarkStyle('fontSize', 0)).toBeNull();
      expect(buildMarkStyle('fontSize', -5)).toBeNull();
      expect(buildMarkStyle('fontSize', 'large')).toBeNull();
    });

    it('fontFamily simple identifier → unquoted', () => {
      expect(buildMarkStyle('fontFamily', 'Inter')).toBe('font-family:Inter');
      expect(buildMarkStyle('fontFamily', 'sans-serif')).toBe(
        'font-family:sans-serif',
      );
    });

    it('fontFamily with spaces → quoted', () => {
      expect(buildMarkStyle('fontFamily', 'Roboto Mono')).toBe(
        "font-family:'Roboto Mono'",
      );
    });

    it('fontFamily with quote → escaped + quoted', () => {
      expect(buildMarkStyle('fontFamily', "O'Brien")).toBe(
        "font-family:'O\\'Brien'",
      );
    });

    it('fontFamily empty → null', () => {
      expect(buildMarkStyle('fontFamily', '')).toBeNull();
    });

    it('fontWeight → font-weight:N', () => {
      expect(buildMarkStyle('fontWeight', 400)).toBe('font-weight:400');
      expect(buildMarkStyle('fontWeight', 700)).toBe('font-weight:700');
    });

    it('fontStyle italic → CSS italic, normal → null (default, no override)', () => {
      expect(buildMarkStyle('fontStyle', 'italic')).toBe('font-style:italic');
      expect(buildMarkStyle('fontStyle', 'normal')).toBeNull();
    });

    it('letterSpacing px → letter-spacing:Npx', () => {
      expect(buildMarkStyle('letterSpacing', { unit: 'px', value: 2 })).toBe(
        'letter-spacing:2px',
      );
      expect(buildMarkStyle('letterSpacing', { unit: 'px', value: -1 })).toBe(
        'letter-spacing:-1px',
      );
    });

    it('letterSpacing px=0 → null (default, no override)', () => {
      // Default letter-spacing is 0px on the editable root; emitting
      // `letter-spacing:0px` on every mark span just pollutes the DOM.
      expect(
        buildMarkStyle('letterSpacing', { unit: 'px', value: 0 }),
      ).toBeNull();
    });

    it('letterSpacing percent → em so it tracks the resolved fontSize via CSS', () => {
      // 5% of fontSize = 0.05em — CSS does the multiplication so we don't
      // need to know the run's fontSize here.
      expect(
        buildMarkStyle('letterSpacing', { unit: 'percent', value: 5 }),
      ).toBe('letter-spacing:0.05em');
    });

    it("lineHeight auto → 1.2 unitless — the DOM shim's approximation, not the document's line height", () => {
      // Real Auto line height is per-font and belongs to the renderer's
      // canonical layout (Skia measures Inter at 100px as 121, not 120). This
      // is only what the invisible editable uses so the IME and native
      // selection land near the painted glyphs.
      expect(buildMarkStyle('lineHeight', { unit: 'auto' })).toBe(
        'line-height:1.2',
      );
    });

    it('lineHeight px → line-height:Npx', () => {
      expect(buildMarkStyle('lineHeight', { unit: 'px', value: 24 })).toBe(
        'line-height:24px',
      );
    });

    it('lineHeight percent → unitless multiplier (CSS <number>)', () => {
      // CSS treats `line-height: <number>` as a multiplier of the element's
      // fontSize — exactly what the engine does in `resolveLineHeight`.
      expect(
        buildMarkStyle('lineHeight', { unit: 'percent', value: 150 }),
      ).toBe('line-height:1.5');
    });

    it('textCase upper/lower/title → text-transform CSS', () => {
      expect(buildMarkStyle('textCase', 'upper')).toBe(
        'text-transform:uppercase',
      );
      expect(buildMarkStyle('textCase', 'lower')).toBe(
        'text-transform:lowercase',
      );
      expect(buildMarkStyle('textCase', 'title')).toBe(
        'text-transform:capitalize',
      );
    });

    it('textCase none / small-caps → null (no metric-faithful CSS for small-caps)', () => {
      expect(buildMarkStyle('textCase', 'none')).toBeNull();
      // Known limitation: CSS font-variant-caps:small-caps drops to OpenType,
      // which differs across browser/font versions, so we leave the editable
      // un-transformed and accept a small caret drift over rendered small-caps.
      expect(buildMarkStyle('textCase', 'small-caps')).toBeNull();
    });

    it('visual-only marks → null (color, decoration variants, hyperlink)', () => {
      // These would either reveal glyphs underneath the transparent editable
      // (color) or add no metric (decoration) — kept out of the CSS path.
      expect(buildMarkStyle('color', '#ff0000')).toBeNull();
      expect(buildMarkStyle('textDecoration', 'underline')).toBeNull();
      expect(
        buildMarkStyle('hyperlink', {
          type: 'url',
          value: 'https://example.com',
        }),
      ).toBeNull();
    });

    it('unknown mark name → null (forward-compat for marks added later)', () => {
      expect(buildMarkStyle('newFeatureMark', 'whatever')).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // Mark toDOM round-trip — verify the styledSpan factory wires buildMarkStyle
  // through to the actual PM Mark output so PM renders styled spans on the
  // editable. These are the assertions a future "stop emitting CSS on marks"
  // accidental refactor would have to disable on purpose.
  // -------------------------------------------------------------------------

  describe('mark toDOM emits inline CSS for metric-affecting marks', () => {
    function callToDOM(
      markName: string,
      value: unknown,
    ): { tag: string; attrs?: Record<string, string> } {
      const spec = textSchema.marks[markName];
      const mark = spec!.create({ value, tokenRef: null });
      const toDOM = spec!.spec.toDOM as (
        m: typeof mark,
        inline: boolean,
      ) => unknown;
      const out = toDOM(mark, true) as readonly unknown[];
      const tag = out[0] as string;
      const second = out[1];
      // Either ['span', { style: ... }, 0] or ['span', 0]
      const attrs =
        typeof second === 'object' && second !== null && !Array.isArray(second)
          ? (second as Record<string, string>)
          : undefined;
      return { tag, attrs };
    }

    it('fontSize 24 → span style="font-size:24px"', () => {
      const out = callToDOM('fontSize', 24);
      expect(out.tag).toBe('span');
      expect(out.attrs?.style).toBe('font-size:24px');
    });

    it('fontFamily "Roboto Mono" → quoted CSS family', () => {
      const out = callToDOM('fontFamily', 'Roboto Mono');
      expect(out.attrs?.style).toBe("font-family:'Roboto Mono'");
    });

    it('fontWeight 700 → span style="font-weight:700"', () => {
      const out = callToDOM('fontWeight', 700);
      expect(out.attrs?.style).toBe('font-weight:700');
    });

    it('fontStyle italic → span style="font-style:italic"', () => {
      const out = callToDOM('fontStyle', 'italic');
      expect(out.attrs?.style).toBe('font-style:italic');
    });

    it('fontStyle normal → bare span (default, no style)', () => {
      const out = callToDOM('fontStyle', 'normal');
      expect(out.attrs).toBeUndefined();
    });

    it('letterSpacing 2px → span style="letter-spacing:2px"', () => {
      const out = callToDOM('letterSpacing', { unit: 'px', value: 2 });
      expect(out.attrs?.style).toBe('letter-spacing:2px');
    });

    it('lineHeight auto → span style="line-height:1.2"', () => {
      const out = callToDOM('lineHeight', { unit: 'auto' });
      expect(out.attrs?.style).toBe('line-height:1.2');
    });

    it('textCase upper → span style="text-transform:uppercase"', () => {
      const out = callToDOM('textCase', 'upper');
      expect(out.attrs?.style).toBe('text-transform:uppercase');
    });

    it("color mark stays bare so editable color: transparent isn't overridden", () => {
      const out = callToDOM('color', '#ff0000');
      expect(out.attrs).toBeUndefined();
    });

    it('textDecoration underline → bare span (decoration is visual-only)', () => {
      const out = callToDOM('textDecoration', 'underline');
      expect(out.attrs).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // Paragraph toDOM — block-level attrs that drive line wrap + vertical flow.
  // -------------------------------------------------------------------------

  describe('paragraph toDOM emits inline CSS for block-level attrs', () => {
    function call(attrs: Record<string, unknown>): {
      tag: string;
      style?: string;
    } {
      const p = textSchema.nodes.paragraph!.create(attrs);
      const toDOM = textSchema.nodes.paragraph!.spec.toDOM as (
        n: typeof p,
      ) => unknown;
      const out = toDOM(p) as readonly unknown[];
      const tag = out[0] as string;
      const second = out[1];
      const attrsOut =
        typeof second === 'object' && second !== null && !Array.isArray(second)
          ? (second as Record<string, string>)
          : undefined;
      return { tag, style: attrsOut?.style };
    }

    it('default paragraph retains the CSS layout quantum without moving its left edge', () => {
      // Override browser default p margins so the only block gap comes from
      // paragraphSpacing.
      const out = call({});
      expect(out.tag).toBe('p');
      expect(out.style).toBe(
        'margin:0;width:calc(100% + 0.015625px);margin-left:0px',
      );
    });

    it('centered paragraph preserves its authored center with the CSS layout quantum', () => {
      const out = call({ textAlign: 'center' });
      expect(out.style).toBe(
        'margin:0;text-align:center;width:calc(100% + 0.015625px);margin-left:-0.0078125px',
      );
    });

    it('paragraphIndent 24 → margin:0; text-indent:24px', () => {
      const out = call({ paragraphIndent: 24 });
      expect(out.style).toBe(
        'margin:0;text-indent:24px;width:calc(100% + 0.015625px);margin-left:0px',
      );
    });

    it('paragraphSpacing 16 → margin:0; margin-bottom:16px', () => {
      const out = call({ paragraphSpacing: 16 });
      expect(out.style).toBe(
        'margin:0;margin-bottom:16px;width:calc(100% + 0.015625px);margin-left:0px',
      );
    });

    it('combined: justify + 12 indent + 8 spacing', () => {
      const out = call({
        textAlign: 'justify',
        paragraphIndent: 12,
        paragraphSpacing: 8,
      });
      expect(out.style).toBe(
        'margin:0;text-align:justify;text-indent:12px;margin-bottom:8px',
      );
    });
  });

  it('every mark has toDOM so PM can render marked runs without throwing', () => {
    const markNames = [
      'fontSize',
      'fontFamily',
      'fontWeight',
      'fontStyle',
      'color',
      'lineHeight',
      'letterSpacing',
      'textDecoration',
      'textCase',
      'textDecorationStyle',
      'textDecorationOffset',
      'textDecorationThickness',
      'textDecorationColor',
      'textDecorationSkipInk',
      'hyperlink',
    ] as const;
    for (const name of markNames) {
      const spec = textSchema.marks[name];
      expect(spec, name).toBeDefined();
      expect(spec!.spec.toDOM, `${name}.spec.toDOM`).toBeTypeOf('function');
      // Sanity-call: must produce a valid DOMOutputSpec without throwing
      const mark = spec!.create();
      const toDOM = spec!.spec.toDOM as (
        m: typeof mark,
        inline: boolean,
      ) => unknown;
      const result = toDOM(mark, true);
      expect(result, `${name} toDOM result`).toBeDefined();
      // The result should be the ['span', 0] tuple
      expect(Array.isArray(result), `${name} result is array`).toBe(true);
      expect((result as unknown[])[0], `${name} result[0]`).toBe('span');
    }
  });
});
