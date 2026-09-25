import { describe, expect, it } from 'vitest';
import { validateSourceIR } from '@repo/engine/import';
import { createDefaultGeometryStages } from '@repo/renderer/geometry-projection';
import type { ParsedPenpotFile } from '@/features/penpot-import/parsePenpotFile';
import { convertPenpotFileToSourceIR } from '@/features/penpot-import/convertToSourceIR';

const geometryEnvironment = {
  createMeasureContext: () => ({
    font: '',
    measureText: (text: string) => ({ width: text.length * 10 }),
  }),
  resolveFontCoverageFallback: <T>(runs: readonly T[]) => [...runs],
  segmentGraphemes: (text: string) => Array.from(text, (_, index) => index),
  resolveAutoLayoutBaseline: () => undefined,
  compareCodeUnits: (left: string, right: string) =>
    left < right ? -1 : left > right ? 1 : 0,
  createStages: createDefaultGeometryStages,
};

const ROOT_ID = '00000000-0000-0000-0000-000000000000';
const FRAME_ID = '11111111-1111-8111-8111-111111111111';
const FIRST_ID = '22222222-2222-8222-8222-222222222222';
const SECOND_ID = '33333333-3333-8333-8333-333333333333';

function parsed(): ParsedPenpotFile {
  return {
    generatedBy: 'penpot/2.12.0',
    files: [
      {
        id: 'file-id',
        name: 'Buttons',
        features: [],
        pages: [
          {
            id: 'page-id',
            name: 'Components',
            index: 0,
            shapes: [
              {
                id: ROOT_ID,
                name: 'Root Frame',
                type: 'frame',
                parentId: ROOT_ID,
                frameId: ROOT_ID,
                shapes: [FRAME_ID],
                x: 0,
                y: 0,
                width: 0,
                height: 0,
              },
              {
                id: FRAME_ID,
                name: 'Actions',
                type: 'frame',
                parentId: ROOT_ID,
                frameId: FRAME_ID,
                shapes: [FIRST_ID, SECOND_ID],
                x: 100,
                y: 80,
                width: 240,
                height: 80,
                layout: 'flex',
                layoutFlexDir: 'row-reverse',
                layoutWrapType: 'nowrap',
                layoutGap: { rowGap: 7, columnGap: 12 },
                layoutPaddingType: 'multiple',
                layoutPadding: { p1: 10, p2: 20, p3: 30, p4: 40 },
                layoutJustifyContent: 'space-around',
                layoutAlignItems: 'center',
                layoutAlignContent: 'start',
              },
              {
                id: FIRST_ID,
                name: 'Fill child',
                type: 'rect',
                parentId: FRAME_ID,
                frameId: FRAME_ID,
                x: 140,
                y: 100,
                width: 40,
                height: 20,
                layoutItemHSizing: 'fill',
                layoutItemVSizing: 'fix',
                layoutItemAlignSelf: 'center',
              },
              {
                id: SECOND_ID,
                name: 'Hidden child',
                type: 'circle',
                parentId: FRAME_ID,
                frameId: FRAME_ID,
                x: 190,
                y: 100,
                width: 20,
                height: 20,
                hidden: true,
                layoutItemHSizing: 'fix',
                layoutItemVSizing: 'fix',
              },
            ],
          },
        ],
      },
    ],
  };
}

describe('convertPenpotFileToSourceIR', () => {
  it('lowers current Penpot Flex into one settled current Crystal layout', () => {
    const ir = convertPenpotFileToSourceIR(parsed(), geometryEnvironment);

    expect(validateSourceIR(ir)).toEqual({ ok: true });
    const page = ir.pages[0]!;
    expect(page.meta.name).toBe('Components');
    expect(page.rootIds).toEqual([FRAME_ID]);
    expect(page.nodes.map((node) => node.id)).toEqual([
      FRAME_ID,
      SECOND_ID,
      FIRST_ID,
    ]);

    const frame = page.nodes[0]!;
    expect(frame.parentId).toBeNull();
    expect(frame.components.transform).toMatchObject({
      x: 100,
      y: 80,
      width: 240,
      height: 80,
    });
    expect(frame.components.children?.flexLayout).toMatchObject({
      direction: 'horizontal',
      distribution: { mode: 'around', gap: 12 },
      counterAxis: { mode: 'auto', gap: 7 },
      padding: { top: 10, right: 20, bottom: 30, left: 40 },
      alignment: { horizontal: 'start', vertical: 'center' },
      strokesIncludedInLayout: false,
    });

    const hidden = page.nodes[1]!;
    const fill = page.nodes[2]!;
    expect(hidden.components.appearance.visible).toBe(false);
    expect(fill.parentId).toBe(FRAME_ID);
    expect(fill.components.layoutChild).toMatchObject({
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
    });
    expect(fill.components.transform.x).toBeGreaterThanOrEqual(0);
  });

  it('keeps unsupported grid geometry as a static frame and warns', () => {
    const source = parsed();
    const frame = source.files[0]!.pages[0]!.shapes[1]!;
    const withGrid: ParsedPenpotFile = {
      ...source,
      files: [
        {
          ...source.files[0]!,
          pages: [
            {
              ...source.files[0]!.pages[0]!,
              shapes: [
                source.files[0]!.pages[0]!.shapes[0]!,
                { ...frame, layout: 'grid' },
                ...source.files[0]!.pages[0]!.shapes.slice(2),
              ],
            },
          ],
        },
      ],
    };

    const ir = convertPenpotFileToSourceIR(withGrid, geometryEnvironment);

    expect(ir.pages[0]!.nodes[0]!.components.children?.flexLayout).toBeFalsy();
    expect(ir.warnings).toContainEqual(
      expect.objectContaining({
        nodeId: FRAME_ID,
        feature: 'Auto layout grid',
      }),
    );
  });

  it('reports parent-facing Fill degradation for every root Flex container', () => {
    const secondFrameId = '44444444-4444-8444-8444-444444444444';
    const source = parsed();
    const firstFrame = source.files[0]!.pages[0]!.shapes[1]!;
    const root = source.files[0]!.pages[0]!.shapes[0]!;
    const rootFlex = (id: string, name: string, x: number) => ({
      ...firstFrame,
      id,
      name,
      parentId: ROOT_ID,
      frameId: id,
      shapes: [],
      x,
      y: 0,
      width: 100,
      height: 40,
      layoutFlexDir: 'row',
      layoutItemHSizing: 'fill',
      layoutItemVSizing: 'fix',
    });
    const multipleRoots: ParsedPenpotFile = {
      ...source,
      files: [
        {
          ...source.files[0]!,
          pages: [
            {
              ...source.files[0]!.pages[0]!,
              shapes: [
                { ...root, shapes: [FRAME_ID, secondFrameId] },
                rootFlex(FRAME_ID, 'First root Flex', 0),
                rootFlex(secondFrameId, 'Second root Flex', 120),
              ],
            },
          ],
        },
      ],
    };

    const ir = convertPenpotFileToSourceIR(multipleRoots, geometryEnvironment);

    expect(ir.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: FRAME_ID,
          reason: expect.stringContaining('root-level horizontal Fill'),
        }),
        expect.objectContaining({
          nodeId: secondFrameId,
          reason: expect.stringContaining('root-level horizontal Fill'),
        }),
      ]),
    );
  });

  it('rejects unknown Flex enum values instead of silently defaulting them', () => {
    const source = parsed();
    const frame = source.files[0]!.pages[0]!.shapes[1]!;
    const malformed: ParsedPenpotFile = {
      ...source,
      files: [
        {
          ...source.files[0]!,
          pages: [
            {
              ...source.files[0]!.pages[0]!,
              shapes: [
                source.files[0]!.pages[0]!.shapes[0]!,
                { ...frame, layoutAlignItems: 'mystery' },
                ...source.files[0]!.pages[0]!.shapes.slice(2),
              ],
            },
          ],
        },
      ],
    };

    expect(() =>
      convertPenpotFileToSourceIR(malformed, geometryEnvironment),
    ).toThrow(/layoutAlignItems.*unsupported/i);
  });

  it('drops malformed paint colors with explicit warnings instead of turning them black', () => {
    const source = parsed();
    const child = source.files[0]!.pages[0]!.shapes[2]!;
    const malformed: ParsedPenpotFile = {
      ...source,
      files: [
        {
          ...source.files[0]!,
          pages: [
            {
              ...source.files[0]!.pages[0]!,
              shapes: [
                source.files[0]!.pages[0]!.shapes[0]!,
                source.files[0]!.pages[0]!.shapes[1]!,
                {
                  ...child,
                  fills: [{ fillColor: '#not-a-color' }],
                  strokes: [{ strokeColor: '#also-invalid' }],
                },
                source.files[0]!.pages[0]!.shapes[3]!,
              ],
            },
          ],
        },
      ],
    };

    const ir = convertPenpotFileToSourceIR(malformed, geometryEnvironment);
    const imported = ir.pages[0]!.nodes.find((node) => node.id === FIRST_ID)!;

    expect(imported.components.fills?.fills).toEqual([]);
    expect(imported.components.strokes?.strokes).toEqual([]);
    expect(ir.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nodeId: FIRST_ID, feature: 'Fill' }),
        expect.objectContaining({ nodeId: FIRST_ID, feature: 'Stroke' }),
      ]),
    );
  });

  it('surfaces a non-identity Penpot affine matrix and rejects a malformed one', () => {
    const source = parsed();
    const child = source.files[0]!.pages[0]!.shapes[2]!;
    const withTransform = (transform: Readonly<Record<string, unknown>>) => ({
      ...source,
      files: [
        {
          ...source.files[0]!,
          pages: [
            {
              ...source.files[0]!.pages[0]!,
              shapes: [
                source.files[0]!.pages[0]!.shapes[0]!,
                source.files[0]!.pages[0]!.shapes[1]!,
                { ...child, transform },
                source.files[0]!.pages[0]!.shapes[3]!,
              ],
            },
          ],
        },
      ],
    });

    const ir = convertPenpotFileToSourceIR(
      withTransform({ a: 1, b: 0.25, c: 0, d: 1, e: 0, f: 0 }),
      geometryEnvironment,
    );
    expect(ir.warnings).toContainEqual(
      expect.objectContaining({ nodeId: FIRST_ID, feature: 'Transform' }),
    );

    expect(() =>
      convertPenpotFileToSourceIR(
        withTransform({ a: 1, b: 'bad', c: 0, d: 1, e: 0, f: 0 }),
        geometryEnvironment,
      ),
    ).toThrow(/transform.*finite matrix/i);
  });

  it('preserves an unmeasured source text box while settling fractional Flex placement', () => {
    const outerId = '44444444-4444-8444-8444-444444444444';
    const tagId = '55555555-5555-8555-8555-555555555555';
    const textId = '66666666-6666-8666-8666-666666666666';
    const source: ParsedPenpotFile = {
      files: [
        {
          id: 'file-id',
          name: 'Fractional placement',
          features: [],
          pages: [
            {
              id: 'page-id',
              name: 'Fractional placement',
              index: 0,
              shapes: [
                {
                  id: ROOT_ID,
                  name: 'Root Frame',
                  type: 'frame',
                  parentId: ROOT_ID,
                  frameId: ROOT_ID,
                  shapes: [outerId],
                },
                {
                  id: outerId,
                  name: 'Outer',
                  type: 'frame',
                  parentId: ROOT_ID,
                  frameId: ROOT_ID,
                  shapes: [tagId],
                  x: 0,
                  y: 0,
                  width: 159,
                  height: 77,
                  layout: 'flex',
                  layoutFlexDir: 'column',
                  layoutItemHSizing: 'fix',
                  layoutItemVSizing: 'fix',
                  layoutPaddingType: 'simple',
                  layoutPadding: { p1: 0, p2: 0 },
                  layoutGap: { rowGap: 0, columnGap: 0 },
                  layoutJustifyContent: 'start',
                  layoutAlignItems: 'start',
                  layoutAlignContent: 'start',
                },
                {
                  id: tagId,
                  name: 'Tag',
                  type: 'frame',
                  parentId: outerId,
                  frameId: outerId,
                  shapes: [textId],
                  x: 0,
                  y: 0,
                  width: 148,
                  height: 31,
                  layout: 'flex',
                  layoutFlexDir: 'row-reverse',
                  layoutItemHSizing: 'fill',
                  layoutItemVSizing: 'fix',
                  layoutPaddingType: 'simple',
                  layoutPadding: { p1: 8, p2: 18 },
                  layoutGap: { rowGap: 0, columnGap: 10 },
                  layoutJustifyContent: 'center',
                  layoutAlignItems: 'end',
                  layoutAlignContent: 'end',
                },
                {
                  id: textId,
                  name: 'Tag label',
                  type: 'text',
                  parentId: tagId,
                  frameId: tagId,
                  x: 52,
                  y: 8,
                  width: 44,
                  height: 15,
                  layoutItemHSizing: 'fix',
                  layoutItemVSizing: 'fix',
                  content: { type: 'root', children: [] },
                },
              ],
            },
          ],
        },
      ],
    };

    const ir = convertPenpotFileToSourceIR(source, geometryEnvironment);
    const text = ir.pages[0]!.nodes.find((node) => node.id === textId)!;

    // Import settlement has no canonical render-core text provider. Keep the
    // source text box instead of reviving the retired Canvas estimate; the
    // centered 44 px box still proves the half-pixel placement converges.
    expect(text.components.transform.x).toBe(57.5);
  });
});
