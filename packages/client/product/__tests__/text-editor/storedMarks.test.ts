import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  DEFAULT_TEXT_PRESET,
} from '@repo/engine/nodes';
import { buildTextStoredMarks } from '@/features/text-editor/storedMarks';

describe('buildTextStoredMarks', () => {
  it('preserves the exact unit-aware defaults from the canonical preset', () => {
    const values = new Map(
      buildTextStoredMarks(DEFAULT_TEXT_PRESET).map((mark) => [
        mark.type.name,
        mark.attrs.value,
      ]),
    );

    expect(values.get('lineHeight')).toEqual(
      DEFAULT_TEXT_CREATION_PROPERTIES.lineHeight,
    );
    expect(values.get('letterSpacing')).toEqual(
      DEFAULT_TEXT_CREATION_PROPERTIES.letterSpacing,
    );
  });

  it('canonicalizes fontSize when constructing stored marks', () => {
    const valuesFor = (fontSize: number) =>
      new Map(
        buildTextStoredMarks({
          ...DEFAULT_TEXT_PRESET,
          runs: { ...DEFAULT_TEXT_PRESET.runs, fontSize },
        }).map((mark) => [mark.type.name, mark.attrs.value]),
      );

    expect(valuesFor(200_000).get('fontSize')).toBe(100_000);
    expect(valuesFor(Number.NaN).get('fontSize')).toBe(16);
  });

  it('uses an exact creation snapshot for sticky marks without binding them', () => {
    const marks = buildTextStoredMarks(DEFAULT_TEXT_PRESET, {
      fontFamily: 'Roboto',
      fontWeight: 700,
      fontSize: 18.5,
      lineHeight: { unit: 'percent', value: 145 },
      letterSpacing: { unit: 'px', value: 1.25 },
      horizontalAlignment: 'center',
      verticalAlignment: 'bottom',
    });
    const byType = new Map(marks.map((mark) => [mark.type.name, mark]));

    expect(byType.get('fontFamily')?.attrs).toEqual({
      value: 'Roboto',
      tokenRef: null,
    });
    expect(byType.get('fontWeight')?.attrs.value).toBe(700);
    expect(byType.get('fontSize')?.attrs.value).toBe(18.5);
    expect(byType.get('lineHeight')?.attrs.value).toEqual({
      unit: 'percent',
      value: 145,
    });
    expect(byType.get('letterSpacing')?.attrs.value).toEqual({
      unit: 'px',
      value: 1.25,
    });
    for (const markName of [
      'fontFamily',
      'fontWeight',
      'fontSize',
      'lineHeight',
      'letterSpacing',
    ]) {
      expect(byType.get(markName)?.attrs.tokenRef).toBeNull();
    }
    expect(byType.has('fills')).toBe(false);
    expect(byType.has('color')).toBe(false);
    expect(byType.has('colorOpacity')).toBe(false);
    expect(DEFAULT_TEXT_PRESET.fills).toEqual([
      {
        paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
        opacity: 1,
        visible: true,
      },
    ]);
  });
});
