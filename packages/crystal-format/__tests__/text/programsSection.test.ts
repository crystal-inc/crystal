import { describe, expect, it } from 'vitest';
import { validateProgramDefinition, type ProgramDefinition } from '@repo/paint';
import { documentPrograms, nodeProgramIds } from '../../src';
import {
  documentEquals,
  emptyDocument,
  withNode,
} from '../../src/model/document';
import {
  canonicalProgramDefinition,
  programsById,
} from '../../src/model/programs';
import type { CrystalDocument } from '../../src/model/types';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

const lineField: ProgramDefinition = {
  id: 'line-field',
  name: 'Line field',
  role: 'fill',
  source:
    'uniform float density;\nhalf4 main(float2 p) {\n  return p.x < density ? half4(1) : half4(0, 0, 0, 1);\n}',
  inputs: [
    {
      name: 'density',
      label: 'Density',
      type: 'number',
      min: 0,
      max: 100,
      step: 0.5,
      unit: 'px',
      default: 12.25,
    },
    {
      name: 'tint',
      label: 'Tint <main>',
      type: 'color',
      default: [0.1, 0.2, 0.3, 1],
    },
    { name: 'origin', label: 'Origin', type: 'point', default: [0.5, 0.5] },
    {
      name: 'mode',
      label: 'Mode',
      type: 'choice',
      options: [
        { label: 'A', value: 0 },
        { label: 'B', value: 1 },
      ],
      default: 1,
    },
    { name: 'animate', label: 'Animate', type: 'toggle', default: true },
  ],
  pass: {
    source: 'half4 main(float2 p) { return prev.eval(p); }',
    resolutionScale: 0.5,
  },
};

const glow: ProgramDefinition = {
  id: 'glow',
  name: 'Glow',
  role: 'effect',
  source: 'half4 main(float2 p) { return content.eval(p); }',
  inputs: [],
  bleed: 24,
};

function docWith(...programs: ProgramDefinition[]): CrystalDocument {
  return {
    ...emptyDocument(),
    pages: [{ id: 'p', name: 'Page' }],
    programs: programsById(programs),
  };
}

describe('<Programs>', () => {
  it('prints after <Themes> and before the pages, and parse(print(doc)) is doc', () => {
    const doc = withNode(docWith(lineField, glow), {
      id: 'shape',
      type: 'rect',
      pageId: 'p',
      parentId: null,
      text: null,
      attrs: {
        name: 'Shape',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        fill: [
          {
            paint: { type: 'program', programId: 'line-field', inputs: {} },
            opacity: 1,
            visible: true,
          },
        ],
        effects: [
          { type: 'program', programId: 'glow', inputs: {}, visible: true },
        ],
      },
    });
    const text = print(doc);
    expect(text.indexOf('<Programs>')).toBeGreaterThan(0);
    expect(text.indexOf('<Programs>')).toBeLessThan(text.indexOf('<Page'));
    // Sources are raw: `<` inside a source is not escaped.
    expect(text).toContain('return p.x < density ?');
    const parsed = parse(text, { mode: 'strict' });
    expect(parsed.diagnostics).toEqual([]);
    expect(documentEquals(parsed.doc, doc)).toBe(true);
    expect(print(parsed.doc)).toBe(text);
    expect([...documentPrograms(parsed.doc).keys()]).toEqual([
      'glow',
      'line-field',
    ]);
    expect([...nodeProgramIds(parsed.doc.nodes.get('shape')!)].sort()).toEqual([
      'glow',
      'line-field',
    ]);
  });

  it('reads a legacy document without programs as an empty map and prints no section', () => {
    const { programs: _programs, ...legacy } = docWith();
    expect(documentPrograms(legacy).size).toBe(0);
    expect(print(legacy)).not.toContain('Programs');
  });

  it('prints only the requested programs with `programIds`', () => {
    const text = print(docWith(lineField, glow), { programIds: ['glow'] });
    expect(text).toContain('<Program id="glow"');
    expect(text).not.toContain('line-field');
  });

  it('strict rejects a program failing validateProgramDefinition', () => {
    const text = `<Crystal version="1">
  <Programs>
    <Program id="bad" name="Bad" role="fill" inputs={[{"name":"a","label":"A","type":"number","default":1}]}>
      <Source>half4 main(float2 p) { return half4(1); }</Source>
    </Program>
  </Programs>
  <Page id="p" name="Page" />
</Crystal>`;
    const parsed = parse(text, { mode: 'strict' });
    expect(parsed.ok).toBe(false);
    expect(
      parsed.diagnostics.some(
        (d) =>
          d.code === 'program' && d.nodeId === 'bad' && /min/.test(d.message),
      ),
    ).toBe(true);
    expect(documentPrograms(parsed.doc).size).toBe(0);
  });

  it('lenient drops an invalid program with a diagnostic and keeps the valid one', () => {
    const text = `<Crystal version="1">
  <Programs>
    <Program id="glow" name="Glow" role="effect" bleed={24}>
      <Source>half4 main(float2 p) { return content.eval(p); }</Source>
    </Program>
    <Program id="no-source" name="Nothing" role="fill" />
  </Programs>
  <Page id="p" name="Page" />
</Crystal>`;
    const parsed = parse(text, { mode: 'lenient' });
    expect(parsed.ok).toBe(true);
    expect([...documentPrograms(parsed.doc).keys()]).toEqual(['glow']);
    expect(
      parsed.diagnostics.some(
        (d) => d.code === 'program' && d.nodeId === 'no-source',
      ),
    ).toBe(true);
  });

  it('refuses a <Program> outside <Programs> and a duplicate id', () => {
    const body =
      '<Source>half4 main(float2 p) { return half4(1); }</Source></Program>';
    const outside = parse(
      `<Crystal version="1"><Program id="x" name="X" role="fill">${body}<Page id="p" name="P" /></Crystal>`,
      { mode: 'strict' },
    );
    expect(outside.diagnostics.some((d) => d.code === 'structure')).toBe(true);
    expect(documentPrograms(outside.doc).size).toBe(0);
    const twice = parse(
      `<Crystal version="1"><Programs><Program id="x" name="X" role="fill">${body}<Program id="x" name="Y" role="fill">${body}</Programs><Page id="p" name="P" /></Crystal>`,
      { mode: 'lenient' },
    );
    expect(twice.diagnostics.some((d) => d.code === 'duplicate-id')).toBe(true);
    expect(documentPrograms(twice.doc).get('x')?.name).toBe('X');
  });

  it('closes a truncated program in lenient mode without throwing', () => {
    const parsed = parse(
      '<Crystal version="1"><Programs><Program id="x" name="X" role="fill"><Source>half4 main(',
      { mode: 'lenient' },
    );
    expect(documentPrograms(parsed.doc).size).toBe(0);
    expect(parsed.diagnostics.some((d) => d.code === 'truncated')).toBe(true);
  });

  it('accepts a numeric string for bleed and resolutionScale', () => {
    const parsed = parse(
      `<Crystal version="1"><Programs><Program id="g" name="G" role="effect" bleed="0"><Source>half4 main(float2 p) { return half4(1); }</Source></Program></Programs></Crystal>`,
      { mode: 'strict' },
    );
    expect(parsed.diagnostics).toEqual([]);
    expect(documentPrograms(parsed.doc).get('g')?.bleed).toBe(0);
  });

  it('strict rejects unknown attributes on <Program>, <Source> and <Pass>; lenient drops them and keeps the program', () => {
    const text = `<Crystal version="1"><Programs><Program id="p" name="P" role="fill" color="red"><Source lang="sksl">half4 main(float2 p) { return half4(1); }</Source><Pass resolutionScale={0.5} filter="linear">half4 main(float2 p) { return half4(0); }</Pass></Program></Programs></Crystal>`;
    const strict = parse(text, { mode: 'strict' });
    expect(strict.ok).toBe(false);
    const unknown = (result: typeof strict) =>
      result.diagnostics
        .filter((d) => d.code === 'unknown-attr')
        .map((d) => [d.nodeId, d.attr]);
    expect(unknown(strict)).toEqual([
      ['p', 'color'],
      ['p', 'lang'],
      ['p', 'filter'],
    ]);
    const lenient = parse(text, { mode: 'lenient' });
    expect(unknown(lenient)).toEqual([
      ['p', 'color'],
      ['p', 'lang'],
      ['p', 'filter'],
    ]);
    expect(documentPrograms(lenient.doc).get('p')).toEqual({
      id: 'p',
      name: 'P',
      role: 'fill',
      source: 'half4 main(float2 p) { return half4(1); }',
      inputs: [],
      pass: {
        source: 'half4 main(float2 p) { return half4(0); }',
        resolutionScale: 0.5,
      },
    });
  });

  it('reports unknown <Program> attributes even when the id is missing or repeated', () => {
    const body =
      '<Source>half4 main(float2 p) { return half4(1); }</Source></Program>';
    const parsed = parse(
      `<Crystal version="1"><Programs><Program name="X" role="fill" bogus="1">${body}<Program id="d" name="D" role="fill">${body}<Program id="d" name="D2" role="fill" extra={2}>${body}</Programs></Crystal>`,
      { mode: 'lenient' },
    );
    expect(
      parsed.diagnostics
        .filter((d) => d.code === 'unknown-attr')
        .map((d) => d.attr),
    ).toEqual(['bogus', 'extra']);
    expect(parsed.diagnostics.some((d) => d.code === 'missing-id')).toBe(true);
    expect(parsed.diagnostics.some((d) => d.code === 'duplicate-id')).toBe(
      true,
    );
  });

  it('keeps a definition valid when rounding to 4 decimals would invalidate it', () => {
    const tiny: ProgramDefinition = {
      ...lineField,
      pass: { source: lineField.pass!.source, resolutionScale: 0.00001 },
    };
    const canonical = canonicalProgramDefinition(tiny);
    expect(canonical.pass?.resolutionScale).toBe(0.0001);
    expect(validateProgramDefinition(canonical).ok).toBe(true);
    const text = print(docWith(canonical));
    const parsed = parse(text, { mode: 'strict' });
    expect(parsed.diagnostics).toEqual([]);
    expect(documentPrograms(parsed.doc).get('line-field')).toEqual(canonical);
  });
});
